// bb-plugin-quick-reply — frontend entry.
//
// What: registers the two halves of Quick Reply.
//   1. A content script (content.ts) that puts agree / disagree / tell-me-more /
//      comment buttons on each line of agent replies.
//   2. A bar above the thread's message box: "↑ Replies: N ↓", Clear, and
//      "Submit replies", which sends the marks to the agent.
// Why: reviewing long agent output line by line without copying text, and
//   without the agent knowing a tool is involved: what it receives is an
//   ordinary message from the user.
// Design notes:
//   - Sending goes through the composer handle (`useComposer().submit`), the
//     same path as pressing Enter, so BB queues the message if the agent is
//     still working, and the user's provider/model choices apply.
//   - Whatever the user had typed in the message box stays: the replies are
//     added after it and sent together. If sending fails, the message box is
//     restored to what it was and the marks are kept.
//   - Marks are cleared only for the lines that were actually sent, so a mark
//     added while sending survives.
//   - The bar shows only how many lines are marked. ↑ / ↓ scroll the chat to
//     each marked line in turn (content.ts, jumpToMark), so the user can check
//     what they are sending once the lines have scrolled away. Which mark is
//     current is deliberately not shown.

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ComposerDraftSnapshot } from "@get-bb/plugin-sdk";
import { definePluginApp, useComposer } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { jumpToMark, mountLineControls, rowRanks } from "./content.ts";
import { formatReplies, orderMarks } from "./lib/format.ts";
import { iconPaths, type IconName } from "./lib/icons.ts";
import type { Direction } from "./lib/step.ts";
import { marksStore, type LineMark } from "./lib/marks.ts";
import "./app.css";

/**
 * Subscribe a component to one thread's marks.
 * Returns the thread's marks (stable reference between changes); empty when
 * `threadId` is null.
 */
const NO_MARKS: readonly LineMark[] = Object.freeze([]);

function useThreadMarks(threadId: string | null): readonly LineMark[] {
  const store = marksStore();
  // The snapshot must be referentially stable between changes, hence the
  // shared empty array rather than a fresh `[]`.
  return useSyncExternalStore(store.subscribe, () =>
    threadId === null ? NO_MARKS : store.forThread(threadId),
  );
}

/**
 * One icon-only button of the bar (↑ / ↓), styled like the line toolbar's.
 * `onPointerDown` keeps focus in the message box when it is clicked.
 */
function IconButton(props: { icon: IconName; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="lr-button"
      title={props.label}
      aria-label={props.label}
      onPointerDown={(event) => event.preventDefault()}
      onClick={props.onClick}
    >
      <svg
        className="lr-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {iconPaths(props.icon).map((d) => (
          <path key={d} d={d} />
        ))}
      </svg>
    </button>
  );
}

/**
 * The bar above a thread's message box. Renders nothing until the thread has
 * at least one marked line.
 *
 * Post-conditions (on ↑ / ↓): scrolls the chat to the previous / next marked
 * line and flashes it; shows a toast when that line cannot be found.
 *
 * Post-conditions (on Submit replies): appends the formatted replies to the
 * message box, submits it, and on success removes the sent marks. On
 * failure: restores the message box and shows an error toast.
 */
/**
 * A send in progress: the replies are already in the message box and wait for
 * the next render to submit (see RepliesBar).
 */
interface PendingSend {
  threadId: string;
  sent: readonly LineMark[];
  saved: ComposerDraftSnapshot;
}

/** Elements where Enter has its own meaning; Enter there is never taken over. */
const INTERACTIVE = [
  "input",
  "textarea",
  "select",
  "button",
  "a[href]",
  "[contenteditable]:not([contenteditable='false'])",
  "[role='button']",
  "[role='link']",
  "[role='menu']",
  "[role='menuitem']",
  "[role='listbox']",
  "[role='option']",
  "[role='textbox']",
  "[role='dialog']",
  "[role='alertdialog']",
].join(", ");

/**
 * The message box editor that belongs to the composer holding `bar`: the
 * editable element inside the nearest ancestor of `bar` that has one.
 */
function composerEditorOf(bar: Element): Element | null {
  for (let node = bar.parentElement; node !== null; node = node.parentElement) {
    const editor = node.querySelector('[contenteditable="true"], textarea');
    if (editor !== null) return editor;
  }
  return null;
}

function RepliesBar() {
  const composer = useComposer();
  const threadId = composer.scope.kind === "thread" ? composer.scope.threadId : null;
  const marks = useThreadMarks(threadId);
  const [sending, setSending] = useState(false);
  const [pending, setPending] = useState<PendingSend | null>(null);

  // Submit only once the inserted replies have reached a render. The host
  // decides whether Enter may submit (`isSubmittingBlocked`) from the draft it
  // last rendered, so calling `submit` right after `insert` with an empty
  // message box is rejected with "Type a message first."
  const draft = composer.draft;
  useEffect(() => {
    if (pending === null || draft === pending.saved) return;
    setPending(null);
    const { threadId: sentThreadId, sent, saved } = pending;
    // The SDK requires an options object; `experimental_data` only reaches
    // other plugins' dispatch hooks, never the agent.
    composer
      .submit({ experimental_data: null })
      .then(() => marksStore().remove(sentThreadId, sent))
      .catch((cause: unknown) => {
        composer.replace(saved);
        toast.error(
          `Replies not sent: ${cause instanceof Error ? cause.message : String(cause)}`,
        );
      })
      .finally(() => setSending(false));
  }, [pending, draft, composer]);

  // Enter in an empty message box submits the replies, as if the user had
  // clicked "Submit replies". BB offers no composer key hook, so this listens
  // on the window (capture phase, ahead of BB's own key handlers). It acts
  // when the key comes from this composer's editor (the nearest editable
  // element around the bar) or from no control at all (focus on the page
  // itself, e.g. after reading or marking lines). Enter on any other input,
  // button, link, menu or dialog keeps its usual meaning, as does Enter with
  // text in the box.
  const barRef = useRef<HTMLDivElement>(null);
  const enterSubmitRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const submitReplies = enterSubmitRef.current;
      const bar = barRef.current;
      if (submitReplies === null || bar === null) return;
      if (event.key !== "Enter" || event.isComposing) return;
      if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.defaultPrevented || bar.offsetParent === null) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (!composerEditorOf(bar)?.contains(target) && target.closest(INTERACTIVE) !== null) return;
      event.preventDefault();
      event.stopPropagation();
      submitReplies();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  if (threadId === null || marks.length === 0) {
    enterSubmitRef.current = null;
    return null;
  }

  const jump = async (direction: Direction) => {
    const result = await jumpToMark(threadId, direction);
    if (result === "missing") {
      toast("Couldn't find that line in the chat. The reply may have changed since you marked it.");
    }
  };

  const submit = () => {
    if (sending) return;
    const sent = orderMarks(marks, rowRanks());
    const saved = composer.draft;
    setSending(true);
    try {
      composer.insert(formatReplies(sent), { at: "end", block: true });
      setPending({ threadId, sent, saved });
    } catch (cause) {
      composer.replace(saved);
      setSending(false);
      toast.error(
        `Replies not sent: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
  };
  enterSubmitRef.current = composer.isEmpty ? submit : null;

  return (
    <div ref={barRef} className="lr-bar" role="region" aria-label="Line replies">
      <span className="lr-nav">
        <IconButton icon="arrow-up" label="Previous marked line" onClick={() => void jump("previous")} />
        <span className="lr-count">Replies: {marks.length}</span>
        <IconButton icon="arrow-down" label="Next marked line" onClick={() => void jump("next")} />
      </span>
      <span className="lr-spacer" />
      <button
        type="button"
        className="lr-text-button"
        disabled={sending}
        onClick={() => marksStore().clearThread(threadId)}
      >
        Clear
      </button>
      <button
        type="button"
        className="lr-text-button lr-primary"
        disabled={sending}
        onClick={submit}
      >
        {sending ? "Sending…" : "Submit replies"}
      </button>
    </div>
  );
}

export default definePluginApp((app) => {
  app.contentScripts.register({
    id: "line-controls",
    mount: ({ signal }) => mountLineControls(signal),
  });
  app.composer.customize({
    id: "replies-bar",
    scopes: ["thread"],
    banners: [{ id: "replies", chrome: "bare", component: RepliesBar }],
  });
});
