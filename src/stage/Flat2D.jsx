/**
 * The flat 2D version of a twin: shown when WebGL2 is missing, motion is
 * reduced, or the tier is 'still'. Each twin passes its own 2D plan as
 * children; with no children a plain labelled panel stands in.
 */
export default function Flat2D({ children, label = 'Flat view', reason }) {
  return (
    <div
      data-testid="stage-flat2d"
      data-reason={reason || undefined}
      role="img"
      aria-label={label}
      className="relative h-full min-h-[200px] w-full overflow-hidden rounded-2xl bg-neutral-100 text-neutral-700"
    >
      {children ?? (
        <div className="flex h-full min-h-[200px] items-center justify-center p-6 text-sm">{label}</div>
      )}
    </div>
  );
}
