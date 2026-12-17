// Completion while typing: CodeMirror's list, filled by core's completeAt.
import {
	autocompletion,
	type Completion,
	type CompletionContext,
	type CompletionResult,
	insertCompletionText,
	pickedCompletion,
	snippet,
	startCompletion,
} from "@codemirror/autocomplete";
import type { Extension, Transaction } from "@codemirror/state";
import { type CompletionItem, completeAt } from "../core/latex/complete";
import type { SourceFile } from "../core/latex/project";
import type { Range } from "../core/latex/scan";

export interface CompletionConfig {
	/** The open file's repository path. */
	path: string;
	/** The project's entry file, or "" when it has none. */
	entry: string;
	/** The project's other `.tex` and `.bib` files, as last loaded. */
	sources: () => readonly SourceFile[];
}

/** Completion for one open `.tex` file, in either mode. */
export function completion(config: CompletionConfig): Extension {
	const source = (cx: CompletionContext): CompletionResult | null => {
		if (cx.state.readOnly) return null;
		const found = completeAt(
			{ path: config.path, text: cx.state.doc.toString() },
			cx.pos,
			config.sources().filter((f) => f.path !== config.path),
			config.entry,
		);
		if (!found) return null;
		// Core has matched and ordered the items, so CodeMirror does not filter
		// them. `update` asks again on each keystroke at once, so the list is
		// never stale, which would make Enter start a new line instead.
		return {
			from: found.from,
			to: found.to,
			filter: false,
			options: found.items.map(option),
			update: (_current, _from, _to, next) => source(next),
		};
	};
	return autocompletion({ icons: false, override: [source] });
}

function option(item: CompletionItem): Completion {
	const { label, detail, info, insert, fields = [], keys } = item;
	if (insert === undefined) return { label, detail, info };
	const fill = snippet(template(insert, fields));
	return {
		label,
		detail,
		info,
		apply: (view, completion, from, to) => {
			// Plain text first, which the tracked-change filter may wrap in
			// markup, then the fields over the text where it landed. The snippet
			// would write the same text again; only its selection and fields
			// are taken, so the text goes in once and one Undo takes it back.
			view.dispatch({
				...insertCompletionText(view.state, insert, from, to),
				annotations: pickedCompletion.of(completion),
			});
			const end = view.state.selection.main.head;
			const start = end - insert.length;
			if (view.state.sliceDoc(start, end) === insert) {
				const editor = {
					state: view.state,
					dispatch: (tr: Transaction) => {
						if (tr.newDoc.eq(tr.startState.doc))
							view.dispatch({ selection: tr.selection, effects: tr.effects });
					},
				};
				fill(editor, null, start, end);
			}
			if (keys) startCompletion(view);
		},
	};
}

// CodeMirror's snippet syntax for `insert`: each field as `${n:word}`, and a
// last stop after it. Braces stay unescaped: the parser reads a field only
// after `$` or `#`, which a command and its words never hold, and its
// unescaping of `\{` puts a field that follows `\}\{` one character late.
function template(insert: string, fields: readonly Range[]): string {
	let out = "";
	let at = 0;
	fields.forEach((f, i) => {
		out += `${insert.slice(at, f.from)}\${${i + 1}:${insert.slice(f.from, f.to)}}`;
		at = f.to;
	});
	return `${out}${insert.slice(at)}\${0}`;
}
