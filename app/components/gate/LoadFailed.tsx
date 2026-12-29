import { ErrorText, GateBrand } from "./GateFrame";

export function LoadFailed({ what, why, onRetry, children }: { what: string; why: string; onRetry: () => void; children?: React.ReactNode }) {
  return (
    <>
      <GateBrand />
      <div className="form">
        <p className="lead">{what}</p>
        <ErrorText text={why} />
        <button type="button" className="primary" onClick={onRetry}>
          Try again
        </button>
        {children}
      </div>
    </>
  );
}
