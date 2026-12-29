// The cards of Combine changes for files that cannot be merged by words:
// figures, text that is not UTF-8, and files that one side deleted. Each shows
// both versions and asks for one. See "Whole files" in specs/git-workflow.md.
import { type ReactNode, useEffect, useId, useState } from "react";
import type { RepoId } from "../api/client";
import {
	gitMergeVersion,
	type SideName,
	type WholeFile,
	type WholeSide,
} from "../api/git";
import { FigureZoom } from "./FigureZoom";
import { figureUrl } from "./figures";
import { When } from "./Git";

/** What the cards call the two sides: Mine and GitHub's after Get latest,
 * and the current branch and the other one after Merge…. */
export interface Sides {
	mine: string;
	theirs: string;
	branches: boolean;
}

const SIDES: SideName[] = ["mine", "theirs"];

/** What to call one side's version of `path`, in full. */
const versionOf = (sides: Sides, side: SideName, path: string) =>
	sides.branches
		? `the version on ${sides[side]} of ${path}`
		: side === "mine"
			? `your version of ${path}`
			: `GitHub's version of ${path}`;

export function WholeCard({
	id,
	file: f,
	sides,
	onChoose,
}: {
	id: RepoId;
	file: WholeFile;
	sides: Sides;
	onChoose: (side: SideName) => void;
}) {
	const [zoomed, setZoomed] = useState<SideName | null>(null);
	const name = useId();
	const deleted = f.mine.deleted || f.theirs.deleted;
	const who = (side: SideName) =>
		sides.branches
			? sides[side]
			: side === "mine"
				? "You"
				: f.theirs.author || "GitHub";
	const did = (side: SideName) =>
		`${who(side)} ${f[side].deleted ? "deleted" : "changed"}`;
	return (
		<section aria-label={`Versions of ${f.path}`} className="combine-card">
			<p className="combine-state">
				{f.chosen ? "Resolved" : "Needs a choice"}
			</p>
			<p className="help">
				{deleted
					? `${did("mine")} this file, and ${did("theirs")} it. Choose whether to keep it.`
					: f.kind === "text"
						? "Both sides changed this file, and it is not UTF-8 text, so its passages can't be combined. Choosing one version drops every change the other side made to this file. Saving the file as UTF-8 lets Revisions combine it next time."
						: `Both sides changed this ${f.kind === "figure" ? "figure" : "file"}, and the two can't be combined. Choose the version to keep.`}
			</p>
			<fieldset className="combine-sides">
				<legend className="visually-hidden">Version of the file</legend>
				{SIDES.map((side) => {
					const option = !deleted
						? sides[side]
						: f[side].deleted
							? "Delete the file"
							: "Keep the file";
					const label = versionOf(sides, side, f.path);
					// The whole panel is the option's label, so a click anywhere on
					// it chooses it, except on the buttons in it.
					return (
						<label key={side} className="combine-side">
							<span className="combine-side-head">
								<input
									type="radio"
									name={name}
									aria-label={option}
									checked={f.chosen === side}
									onChange={() => onChoose(side)}
								/>
								<b>{option}</b>
								{deleted && <span>{sides[side]}</span>}
								{f[side].author && (
									<span className="muted">
										{f[side].author}, <When iso={f[side].date} />
									</span>
								)}
							</span>
							{f[side].deleted ? (
								<p className="combine-version muted">Deleted</p>
							) : (
								<>
									<Version
										id={id}
										file={f}
										side={side}
										label={label}
										onZoom={() => setZoomed(side)}
									/>
									<Download
										id={id}
										file={f}
										side={side}
										name={sides[side]}
										label={label}
									/>
								</>
							)}
						</label>
					);
				})}
			</fieldset>
			{f.changed && (
				<p className="help">
					This file changed on your computer during the merge. That version
					isn't part of your choice, and will still be there as an uncommitted
					change afterwards.
				</p>
			)}
			{zoomed && (
				<FigureZoom
					id={id}
					path={f.path}
					version={f[zoomed].blob}
					side={zoomed}
					onClose={() => setZoomed(null)}
				/>
			)}
		</section>
	);
}

/** One side's version: the picture, the text, or what is known of a file
 * Revisions cannot show. */
function Version({
	id,
	file: { path, kind, ...file },
	side,
	label,
	onZoom,
}: {
	id: RepoId;
	file: WholeFile;
	side: SideName;
	label: string;
	onZoom: () => void;
}) {
	const { blob } = file[side];
	const [shown, setShown] = useState<ReactNode>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a version's blob names its content, and onZoom only opens it
	useEffect(() => {
		let live = true;
		const show = async (): Promise<ReactNode> => {
			if (kind === "text")
				return (
					<pre className="combine-version">
						{decode(await gitMergeVersion(id, path, side))}
					</pre>
				);
			if (kind === "other") throw new Error("not shown");
			const url = await figureUrl(id, path, blob, side);
			return (
				<div className="combine-version combine-picture">
					<img src={url} alt={label} />
					<button
						type="button"
						className="combine-zoom"
						aria-label={`Enlarge ${label}`}
						title="Enlarge"
						onClick={onZoom}
					>
						<svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
							<path d="M10.5 10.5 14 14M4.5 6.75h4.5M6.75 4.5v4.5" />
							<circle cx="6.75" cy="6.75" r="4.75" />
						</svg>
					</button>
				</div>
			);
		};
		show()
			.catch(() => <Unshown path={path} side={file[side]} />)
			.then((node) => live && setShown(node));
		return () => {
			live = false;
		};
	}, [id, path, kind, side, blob, label]);
	return shown ?? <p className="combine-version muted">Reading…</p>;
}

function Unshown({ path, side }: { path: string; side: WholeSide }) {
	const dot = path.lastIndexOf(".");
	const type =
		dot > path.lastIndexOf("/") + 1
			? `${path.slice(dot + 1).toUpperCase()} file`
			: "File";
	return (
		<p className="combine-version muted">
			{type}, {side.size.toLocaleString("en")} bytes. Revisions can't show it.
		</p>
	);
}

/** Text as its bytes most likely mean it: UTF-8, or else Windows-1252, which
 * covers Latin-1 and gives every byte a character. */
function decode(bytes: ArrayBuffer): string {
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return new TextDecoder("windows-1252").decode(bytes);
	}
}

function Download({
	id,
	file: { path },
	side,
	name,
	label,
}: {
	id: RepoId;
	file: WholeFile;
	side: SideName;
	name: string;
	label: string;
}) {
	const [failed, setFailed] = useState(false);
	const save = async () => {
		try {
			const bytes = await gitMergeVersion(id, path, side);
			// Typed as plain bytes, so an SVG's or page's script never runs with
			// the app's origin, as figures.ts explains.
			const url = URL.createObjectURL(
				new Blob([bytes], { type: "application/octet-stream" }),
			);
			const a = document.createElement("a");
			a.href = url;
			// Named by its side, to tell the two apart in the downloads folder.
			const base = path.slice(path.lastIndexOf("/") + 1);
			const dot = base.lastIndexOf(".") > 0 ? base.lastIndexOf(".") : undefined;
			a.download = `${base.slice(0, dot)} (${name.replaceAll("/", "-")})${dot ? base.slice(dot) : ""}`;
			a.click();
			setTimeout(() => URL.revokeObjectURL(url), 60_000);
			setFailed(false);
		} catch {
			setFailed(true);
		}
	};
	return (
		<div className="row">
			<button
				type="button"
				className="quiet"
				aria-label={`Download ${label}`}
				onClick={save}
			>
				Download
			</button>
			{failed && (
				<span role="alert" className="help">
					The version could not be read. Try again.
				</span>
			)}
		</div>
	);
}
