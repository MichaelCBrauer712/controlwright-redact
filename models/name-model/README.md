# Name model

A 1.4 MB person name detector that runs inside the page, in plain TypeScript, with no WebAssembly, no network and no workers.

| | |
|---|---|
| Source | `@nationaldesignstudio/rampart-edge` 2.0.5 on npm (National Design Studio) |
| License | CC0 1.0 (weights and package). The upstream license text and model card are in `upstream/`. |
| Architecture | 4 layer BERT style encoder, hidden size 256, 8 heads, one layer's weights shared by all four layers, 4 bit weights, 23,910 word piece vocabulary |
| What it labels | Full person names. Bare first names and bare surnames are not names to this model, so client first names and surnames on their own come from the client list. |
| File | `name-model.cwnm`, 1,463,958 bytes, sha256 `a36b2722e2bd38fe46d892169148d99585c91aada03140305cfad4df0d325fed` |

## How the file is made

```bash
npm pack @nationaldesignstudio/rampart-edge@2.0.5
tar xzf nationaldesignstudio-rampart-edge-2.0.5.tgz
pip install onnx numpy
python3 tools/export_name_model.py package/model models/name-model/name-model.cwnm
```

The converter keeps the 4 bit packed weights, drops the gate head that decides whether a message holds personal data, drops the pooler, and appends the vocabulary. The source hashes of the ONNX file and vocabulary are written into the file header.

## How it is checked

`tests/model.test.ts` compares the TypeScript tokenizer with the reference tokenizer on every fixture and the TypeScript engine with onnxruntime on the logits of seven fixtures (`tests/fixtures/name-model-ref.json`). Every token gets the same label. Logits differ by at most about 0.2 because the reference runtime also rounds activations to 8 bits.

## Why the app does not use onnxruntime

The page runs under a content security policy with no network access and no `wasm-unsafe-eval`. Running onnxruntime would need that allowance and a 7 MB engine. The small TypeScript engine keeps the policy strict. The price is speed: roughly 4 ms per token on a slow machine, so about four seconds for a long email.
