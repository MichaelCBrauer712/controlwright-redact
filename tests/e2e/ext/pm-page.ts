// A real ProseMirror editor, the kind of editor ChatGPT and Claude use for their prompt box.
import { schema } from 'prosemirror-schema-basic';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { splitBlock } from 'prosemirror-commands';

const host = document.getElementById('editor-host')!;
const view = new EditorView(host, { state: EditorState.create({ schema }), attributes: { id: host.dataset.id ?? '' }, handleKeyDown: (v, e) => (e.key === 'Enter' && !e.shiftKey ? splitBlock(v.state, v.dispatch) : false) });
(window as unknown as Record<string, unknown>).__pm = view;
(window as unknown as Record<string, unknown>).__paras = () => {
  const out: string[] = [];
  view.state.doc.forEach((n) => out.push(n.textContent));
  return out;
};
