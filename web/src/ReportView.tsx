import type { Report } from "@manja/core";
import { useState } from "react";
import { type Device, postFlag, postVote } from "./api.ts";

const istTime = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });

/** Words for one report's status. Never says a road is safe. */
export function statusWords(r: Report): string {
  if (r.status === "confirmed") return r.type === "photo" ? "Photo confirmed" : "Seen again by a rider";
  if (r.status === "unchecked") return "Not checked lately";
  if (r.status === "gone") return "Reported gone";
  if (r.status === "hidden") return "Flagged";
  if (r.status === "cleared") return "Cleared by crew";
  return r.type === "photo" ? "Photo posted, not confirmed yet" : "String may have fallen here";
}

interface Props {
  report: Report;
  serverTime: string;
  ago: (iso: string, now: string) => string;
  /** Phone location for live votes; undefined if location is off. */
  locate: () => Promise<Device>;
  onDone: (message: string) => void;
  onClose: () => void;
}

/** One report: photo, age, "Still there" / "Gone", and "Report a wrong post". */
export function ReportView({ report: r, serverTime, ago, locate, onDone, onClose }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(action: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
      onDone(done);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const vote = (v: "still" | "gone") =>
    send(
      async () => postVote(r.id, v, r.space === "live" ? await locate() : undefined),
      v === "still" ? "Thanks. Marked still there." : "Thanks. Marked gone.",
    );

  return (
    <div className="report-view">
      <div className="report-head">
        <strong className="name">{r.type === "photo" ? "Photo of string" : "Kite cut"}</strong>
        {r.space === "demo" && <span className="tag">Test post</span>}
      </div>
      {r.photoUrl && (
        <img
          className="photo"
          src={r.photoUrl}
          alt={`String ${r.level === "flyover" ? "on a flyover" : "on a road"}, posted by a rider`}
        />
      )}
      <p className={`report-status ${r.status}`}>{statusWords(r)}</p>
      <p className="muted">
        {r.type === "photo" && (r.level === "flyover" ? "On the flyover. " : "On the road below. ")}
        Posted {istTime.format(new Date(r.createdAt))} IST, {ago(r.createdAt, serverTime)}
        {r.stillCount > 0 && `. ${r.stillCount} still there`}
        {r.goneCount > 0 && `. ${r.goneCount} gone`}
      </p>
      {error && <p className="message">{error}</p>}
      {r.mine ? (
        <p className="muted">This is your post. Other riders confirm it.</p>
      ) : (
        <div className="pair">
          <button type="button" disabled={busy} onClick={() => vote("still")}>
            Still there
          </button>
          <button type="button" disabled={busy} onClick={() => vote("gone")}>
            Gone
          </button>
        </div>
      )}
      <div className="pair">
        <button type="button" className="secondary" onClick={onClose}>
          Back
        </button>
        {!r.mine && (
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={() => send(() => postFlag(r.id), "Thanks. Three reports hide a post.")}
          >
            Report a wrong post
          </button>
        )}
      </div>
    </div>
  );
}
