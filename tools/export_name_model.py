#!/usr/bin/env python3
"""Convert the Rampart Edge ONNX model into the compact container Controlwright Redact loads.

Source: @nationaldesignstudio/rampart-edge (CC0 1.0), model/onnx/model_q4.onnx and model/vocab.txt.
Only the encoder and the span head are kept. The BLOCK/ALLOW gate head and the pooler are dropped.
Weights stay 4 bit packed, so the container is about 1.4 MB.

Usage: python3 tools/export_name_model.py <path to rampart-edge package/model> <output .cwnm>
"""
import hashlib, json, struct, sys
import numpy as np
import onnx
from onnx import numpy_helper

src, out = sys.argv[1], sys.argv[2]
m = onnx.load(f'{src}/onnx/model_q4.onnx')
init = {t.name: t for t in m.graph.initializer}
cfg = json.load(open(f'{src}/config.json'))
vocab = open(f'{src}/vocab.txt', encoding='utf8').read().split('\n')
if vocab and vocab[-1] == '':
    vocab.pop()


def arr(name):
    return numpy_helper.to_array(init[name])


blob = bytearray()
tensors = {}


def put(data: bytes) -> int:
    while len(blob) % 4:
        blob.append(0)
    off = len(blob)
    blob.extend(data)
    return off


def add_f32(name, a):
    a = np.asarray(a, dtype='<f4')
    tensors[name] = {'kind': 'f32', 'shape': list(a.shape), 'off': put(a.tobytes())}


def add_q4(name, qkey, skey, n, k):
    q = arr(qkey).astype(np.uint8)
    s = arr(skey).astype('<f4')
    kb = (k + 31) // 32
    assert q.shape == (n, kb, 16), (name, q.shape)
    assert s.shape == (n, kb), (name, s.shape)
    tensors[name] = {'kind': 'q4', 'n': n, 'k': k, 'qOff': put(q.tobytes()), 'sOff': put(s.tobytes())}


def add_emb4(name, qkey, skey):
    q = arr(qkey).astype(np.int8)  # signed int4 values -8..7
    s = arr(skey).astype('<f4').reshape(-1)
    rows, cols = q.shape
    assert cols % 2 == 0 and s.shape == (rows,)
    assert q.min() >= -8 and q.max() <= 7
    nib = (q.astype(np.int16) & 0xF).astype(np.uint8)
    packed = nib[:, 0::2] | (nib[:, 1::2] << 4)
    tensors[name] = {'kind': 'emb4', 'rows': rows, 'cols': cols, 'qOff': put(packed.tobytes()), 'sOff': put(s.tobytes())}


def add_u8(name, base):
    q = arr(f'{base}.weight_quantized').astype(np.uint8)
    tensors[name] = {
        'kind': 'u8', 'shape': list(q.shape), 'off': put(q.tobytes()),
        'scale': float(arr(f'{base}.weight_scale')), 'zp': int(arr(f'{base}.weight_zero_point')),
    }


L = 'm.encoder.encoder.layer.0'
add_emb4('word', 'm.encoder.embeddings.word_embeddings.table.weight_Q4', 'm.encoder.embeddings.word_embeddings.table.weight_scales')
add_q4('wordProj', 'onnx::MatMul_541_Q4', 'onnx::MatMul_541_scales', 256, 48)
add_u8('tokType', 'm.encoder.embeddings.token_type_embeddings')
add_u8('pos', 'm.encoder.embeddings.position_embeddings')
add_f32('embLnW', arr('m.encoder.embeddings.LayerNorm.weight'))
add_f32('embLnB', arr('m.encoder.embeddings.LayerNorm.bias'))
add_q4('q', 'onnx::MatMul_544_Q4', 'onnx::MatMul_544_scales', 256, 256)
add_q4('k', 'onnx::MatMul_551_Q4', 'onnx::MatMul_551_scales', 256, 256)
add_q4('v', 'onnx::MatMul_552_Q4', 'onnx::MatMul_552_scales', 256, 256)
add_f32('qB', arr(f'{L}.attention.self.query.bias'))
add_f32('kB', arr(f'{L}.attention.self.key.bias'))
add_f32('vB', arr(f'{L}.attention.self.value.bias'))
add_q4('ao', 'onnx::MatMul_558_Q4', 'onnx::MatMul_558_scales', 256, 256)
add_f32('aoB', arr(f'{L}.attention.output.dense.bias'))
add_f32('aoLnW', arr(f'{L}.attention.output.LayerNorm.weight'))
add_f32('aoLnB', arr(f'{L}.attention.output.LayerNorm.bias'))
add_q4('ff1', 'onnx::MatMul_559_Q4', 'onnx::MatMul_559_scales', 1024, 256)
add_f32('ff1B', arr(f'{L}.intermediate.dense.bias'))
add_q4('ff2', 'onnx::MatMul_560_Q4', 'onnx::MatMul_560_scales', 256, 1024)
add_f32('ff2B', arr(f'{L}.output.dense.bias'))
add_f32('outLnW', arr(f'{L}.output.LayerNorm.weight'))
add_f32('outLnB', arr(f'{L}.output.LayerNorm.bias'))
add_q4('span', 'onnx::MatMul_612_Q4', 'onnx::MatMul_612_scales', 19, 256)
add_f32('spanB', arr('m.span_head.bias'))

vocab_bytes = '\n'.join(vocab).encode('utf8')
vocab_off = put(vocab_bytes)

header = {
    'format': 'cwnm',
    'version': 1,
    'source': {
        'package': '@nationaldesignstudio/rampart-edge',
        'license': 'CC0-1.0',
        'onnxSha256': cfg['files']['onnx/model_q4.onnx']['sha256'],
        'vocabSha256': cfg['files']['vocab.txt']['sha256'],
    },
    'arch': {'layers': 4, 'hidden': 256, 'heads': 8, 'headSize': 32, 'ffn': 1024, 'maxPositions': 384, 'eps': 1e-12, 'vocab': len(vocab)},
    'labels': cfg['span_labels'],
    'vocab': {'off': vocab_off, 'len': len(vocab_bytes), 'count': len(vocab)},
    'tensors': tensors,
}
hb = json.dumps(header, separators=(',', ':')).encode('utf8')
pad = (-(12 + len(hb))) % 4
hb += b' ' * pad
with open(out, 'wb') as f:
    f.write(b'CWNM')
    f.write(struct.pack('<II', 1, len(hb)))
    f.write(hb)
    f.write(bytes(blob))
data = open(out, 'rb').read()
print(f'wrote {out}: {len(data):,} bytes, sha256 {hashlib.sha256(data).hexdigest()}')
