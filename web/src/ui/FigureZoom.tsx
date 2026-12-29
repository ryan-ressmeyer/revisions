// The enlarged view of a figure, as large as the window allows. The wheel
// zooms toward the pointer and a drag pans. A PDF figure is drawn again by
// pdf.js for the visible area once the view is still, so it stays sharp at
// any zoom; other figures can only scale their own pixels.
import { getDocument, type PDFPageProxy, type RenderTask } from "pdfjs-dist";
import {
	type PointerEvent,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import type { RepoId } from "../api/client";
import type { SideName } from "../api/git";
import { figureBytes, figureUrl } from "./figures";

/** The most the figure is enlarged beyond fitting the window. */
const MAX = 8;
/** One step of Zoom in, Zoom out, + or −. */
const STEP = 1.5;

/** Zoom over the fitted size, and the figure's top-left in the stage, in CSS pixels. */
interface View {
	z: number;
	x: number;
	y: number;
}

interface Size {
	w: number;
	h: number;
}

// `v` kept in bounds: a figure smaller than the stage is centred, and a
// larger one cannot be dragged off it.
function bounded(v: View, fig: Size, stage: Size): View {
	const z = Math.min(MAX, Math.max(1, v.z));
	const along = (at: number, size: number, room: number) =>
		size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, at));
	return {
		z,
		x: along(v.x, fig.w * z, stage.w),
		y: along(v.y, fig.h * z, stage.h),
	};
}

// `v` zoomed by `factor` about the stage point (px, py), which stays put.
function zoomAt(v: View, factor: number, px: number, py: number): View {
	const z = Math.min(MAX, Math.max(1, v.z * factor));
	const k = z / v.z;
	return { z, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
}

export function FigureZoom({
	id,
	path,
	version,
	side,
	onClose,
}: {
	id: RepoId;
	/** The figure's repository path. */
	path: string;
	/** The file's `fileVersion`; a new one is drawn in place of the old. */
	version: string;
	/** Shows a side's version of the merge in progress; `version` is its blob. */
	side?: SideName;
	onClose: () => void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const stageRef = useRef<HTMLDivElement>(null);
	const sharp = useRef<HTMLDivElement>(null);
	const [url, setUrl] = useState("");
	const [natural, setNatural] = useState<Size | null>(null);
	const [stage, setStage] = useState<Size>({ w: 0, h: 0 });
	const [view, setView] = useState<View>({ z: 1, x: 0, y: 0 });
	const [page, setPage] = useState<PDFPageProxy | null>(null);
	const drag = useRef<{ x: number; y: number; from: View; moved: boolean }>(
		null,
	);

	const fit = natural ? Math.min(stage.w / natural.w, stage.h / natural.h) : 0;
	const fig = { w: (natural?.w ?? 0) * fit, h: (natural?.h ?? 0) * fit };
	const v = bounded(view, fig, stage);
	// For listeners added once, which must see the current sizes.
	const sizes = useRef({ fig, stage });
	sizes.current = { fig, stage };
	const zoomBy = useCallback(
		(factor: number, px: number, py: number) =>
			setView((p) =>
				zoomAt(
					bounded(p, sizes.current.fig, sizes.current.stage),
					factor,
					px,
					py,
				),
			),
		[],
	);

	useEffect(() => {
		const d = dialog.current;
		if (d && !d.open) d.showModal();
	}, []);
	useEffect(() => {
		let live = true;
		figureUrl(id, path, version, side).then(
			(u) => live && setUrl(u),
			() => {},
		);
		return () => {
			live = false;
		};
	}, [id, path, version, side]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: read the file again when its version changes
	useEffect(() => {
		if (!path.toLowerCase().endsWith(".pdf")) return;
		let cancelled = false;
		const task = figureBytes(id, path, side).then((bytes) =>
			getDocument({ data: new Uint8Array(bytes) }),
		);
		task
			.then((t) => t.promise)
			.then((doc) => doc.getPage(1))
			.then((p) => {
				if (!cancelled) setPage(p);
			})
			.catch(() => {});
		return () => {
			cancelled = true;
			setPage(null);
			task.then((t) => t.destroy()).catch(() => {});
		};
	}, [id, path, version, side]);

	useEffect(() => {
		const el = stageRef.current;
		if (!el) return;
		const observer = new ResizeObserver(() =>
			setStage({ w: el.clientWidth, h: el.clientHeight }),
		);
		observer.observe(el);
		// The wheel must not scroll anything else, so its listener is not passive.
		const wheel = (e: WheelEvent) => {
			e.preventDefault();
			const r = el.getBoundingClientRect();
			const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
			zoomBy(Math.exp(-dy * 0.002), e.clientX - r.left, e.clientY - r.top);
		};
		el.addEventListener("wheel", wheel, { passive: false });
		// On the document: a click on the figure leaves focus on the body.
		const key = (e: KeyboardEvent) => {
			const { stage } = sizes.current;
			const step =
				e.key === "+" || e.key === "=" ? STEP : e.key === "-" ? 1 / STEP : 0;
			if (step) zoomBy(step, stage.w / 2, stage.h / 2);
			else if (e.key === "0") setView({ z: 1, x: 0, y: 0 });
			else return;
			e.preventDefault();
		};
		document.addEventListener("keydown", key);
		return () => {
			observer.disconnect();
			el.removeEventListener("wheel", wheel);
			document.removeEventListener("keydown", key);
		};
	}, [zoomBy]);

	// The sharp drawing: hidden while the view moves, drawn again once it
	// has been still for a moment. The new canvas replaces the old one only
	// when complete.
	useEffect(() => {
		const holder = sharp.current;
		if (!holder || !page || !fig.w) return;
		holder.hidden = true;
		let task: RenderTask | null = null;
		const timer = setTimeout(async () => {
			const dpr = window.devicePixelRatio || 1;
			const width = page.getViewport({ scale: 1 }).width;
			const canvas = document.createElement("canvas");
			canvas.width = Math.floor(stage.w * dpr);
			canvas.height = Math.floor(stage.h * dpr);
			task = page.render({
				canvas,
				viewport: page.getViewport({ scale: ((fig.w * v.z) / width) * dpr }),
				transform: [1, 0, 0, 1, v.x * dpr, v.y * dpr],
			});
			try {
				await task.promise;
			} catch {
				return;
			}
			holder.replaceChildren(canvas);
			holder.hidden = false;
		}, 150);
		return () => {
			clearTimeout(timer);
			task?.cancel();
		};
	}, [page, fig.w, stage.w, stage.h, v.z, v.x, v.y]);

	const down = (e: PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0) return;
		e.currentTarget.setPointerCapture(e.pointerId);
		drag.current = { x: e.clientX, y: e.clientY, from: v, moved: false };
	};
	const move = (e: PointerEvent<HTMLDivElement>) => {
		const d = drag.current;
		if (!d) return;
		const dx = e.clientX - d.x;
		const dy = e.clientY - d.y;
		if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
		if (d.moved) setView({ ...d.from, x: d.from.x + dx, y: d.from.y + dy });
	};
	const up = (e: PointerEvent<HTMLDivElement>) => {
		const d = drag.current;
		drag.current = null;
		if (!d || d.moved) return;
		// A click beside the figure, not a drag, closes the view.
		const r = e.currentTarget.getBoundingClientRect();
		const px = e.clientX - r.left - v.x;
		const py = e.clientY - r.top - v.y;
		if (px < 0 || py < 0 || px > fig.w * v.z || py > fig.h * v.z)
			dialog.current?.close();
	};

	const percent = Math.round(v.z * 100);
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: Escape and the Close button are the keyboard route
		<dialog
			ref={dialog}
			className="figure-zoom"
			aria-label={path}
			onClose={onClose}
			onClick={(e) => {
				// The backdrop: a click outside the dialog's box lands on the dialog.
				if (e.target === e.currentTarget) e.currentTarget.close();
			}}
		>
			<div className="figure-zoom-bar">
				<span className="muted figure-zoom-name">{path}</span>
				<span className="row zoom">
					<button
						type="button"
						aria-label="Zoom out"
						onClick={() => zoomBy(1 / STEP, stage.w / 2, stage.h / 2)}
					>
						−
					</button>
					<button
						type="button"
						aria-label={`${percent}%, fit to the window`}
						title="Fit to the window (0)"
						onClick={() => setView({ z: 1, x: 0, y: 0 })}
					>
						{percent}%
					</button>
					<button
						type="button"
						aria-label="Zoom in"
						onClick={() => zoomBy(STEP, stage.w / 2, stage.h / 2)}
					>
						+
					</button>
				</span>
				<button
					type="button"
					className="quiet"
					onClick={() => dialog.current?.close()}
				>
					Close
				</button>
			</div>
			<div
				ref={stageRef}
				className="figure-zoom-stage"
				title="Scroll to zoom, drag to move"
				onPointerDown={down}
				onPointerMove={move}
				onPointerUp={up}
			>
				{url && (
					<img
						src={url}
						alt={path}
						draggable={false}
						onLoad={(e) =>
							setNatural({
								w: e.currentTarget.naturalWidth,
								h: e.currentTarget.naturalHeight,
							})
						}
						style={{
							width: fig.w,
							height: fig.h,
							transform: `translate(${v.x}px, ${v.y}px) scale(${v.z})`,
						}}
					/>
				)}
				<div ref={sharp} className="figure-zoom-sharp" hidden />
			</div>
		</dialog>
	);
}
