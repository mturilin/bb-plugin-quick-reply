import assert from "node:assert/strict";
import { test } from "node:test";
import type { ComposerDraftSnapshot, PluginComposerApi } from "@get-bb/plugin-sdk/app";
import { Window } from "happy-dom";
import type { LineMark } from "./marks.ts";
import { enableReplyOnlySend, interceptSend, submitReplies } from "./send.ts";

test("the native send button can send saved replies with an empty composer", () => {
  const window = new Window();
  window.document.body.innerHTML = `
    <div data-app-composer>
      <div id="bar"></div>
      <button type="submit" data-promptbox-submit-action disabled id="send"></button>
      <div data-app-composer>
        <button type="submit" data-promptbox-submit-action disabled id="other"></button>
      </div>
    </div>`;
  const bar = window.document.getElementById("bar")! as unknown as HTMLElement;
  const button = window.document.getElementById("send")! as unknown as HTMLButtonElement;
  const other = window.document.getElementById("other")! as unknown as HTMLButtonElement;
  const state = {
    isEmpty: true, isSubmitting: false, isSubmittingBlocked: true,
    submittingBlockedReason: "Type a message first." as string | null,
  };
  let sends = 0;
  const disposeIntercept = interceptSend(bar, () => true, () => sends++);

  button.click();
  assert.equal(sends, 0, "a disabled native button suppresses real clicks");
  const dispose = enableReplyOnlySend(bar, state, () => true);
  assert.equal(button.disabled, false);
  assert.equal(other.disabled, true);
  button.click();
  assert.equal(sends, 1);

  dispose();
  assert.equal(button.disabled, true);
  assert.equal(button.hasAttribute("data-lr-reply-send"), false);
  disposeIntercept();
});

test("reply-only send preserves host blocks and restores a populated draft correctly", () => {
  const window = new Window();
  window.document.body.innerHTML = `
    <div data-app-composer>
      <div id="bar"></div>
      <button type="submit" data-promptbox-submit-action disabled id="send"></button>
      <button type="button" data-promptbox-submit-action disabled id="stop"></button>
    </div>`;
  const bar = window.document.getElementById("bar")! as unknown as HTMLElement;
  const button = window.document.getElementById("send")! as unknown as HTMLButtonElement;
  const stop = window.document.getElementById("stop")! as unknown as HTMLButtonElement;
  const state = {
    isEmpty: true, isSubmitting: false, isSubmittingBlocked: true,
    submittingBlockedReason: "Type a message first." as string | null,
  };
  for (const reason of ["Uploading attachments...", "Choose a model first.", "Submitting...", null]) {
    state.submittingBlockedReason = reason;
    const dispose = enableReplyOnlySend(bar, state, () => true);
    assert.equal(button.disabled, true);
    dispose();
  }
  state.submittingBlockedReason = "Type a message first.";
  const noReplies = enableReplyOnlySend(bar, state, () => false);
  assert.equal(button.disabled, true);
  noReplies();
  state.isSubmitting = true;
  const submitting = enableReplyOnlySend(bar, state, () => true);
  assert.equal(button.disabled, true);
  submitting();
  state.isSubmitting = false;
  const dispose = enableReplyOnlySend(bar, state, () => true);
  assert.equal(button.disabled, false);
  assert.equal(stop.disabled, true);
  state.isEmpty = false;
  state.isSubmittingBlocked = false;
  state.submittingBlockedReason = null;
  dispose();
  assert.equal(button.disabled, false, "typing a note must leave the host's ready button enabled");
});

test("reply-only send tracks host rerenders and leaves a replacement Stop control alone", async () => {
  const window = new Window();
  window.document.body.innerHTML = `
    <div data-app-composer><div id="bar"></div>
      <button type="submit" data-promptbox-submit-action disabled id="send"></button>
    </div>`;
  const bar = window.document.getElementById("bar")! as unknown as HTMLElement;
  const state = {
    isEmpty: true, isSubmitting: false, isSubmittingBlocked: true,
    submittingBlockedReason: "Type a message first.",
  };
  const dispose = enableReplyOnlySend(bar, state, () => true);
  const button = window.document.getElementById("send")! as unknown as HTMLButtonElement;
  button.disabled = true;
  await window.happyDOM.whenAsyncComplete();
  assert.equal(button.disabled, false);
  button.type = "button";
  await window.happyDOM.whenAsyncComplete();
  assert.equal(button.disabled, false, "Stop must remain usable");
  assert.equal(button.hasAttribute("data-lr-reply-send"), false);

  const replacement = window.document.createElement("button");
  replacement.type = "submit";
  replacement.setAttribute("data-promptbox-submit-action", "");
  replacement.disabled = true;
  button.replaceWith(replacement as unknown as HTMLButtonElement);
  await window.happyDOM.whenAsyncComplete();
  assert.equal(replacement.disabled, false);
  dispose();
  assert.equal(replacement.disabled, true);
});

test("only the owning composer intercepts its send arrow and plain Enter", () => {
  const window = new Window();
  window.document.body.innerHTML = `
    <div data-app-composer>
      <div id="bar"></div>
      <div data-promptbox-editor-content><div id="editor" contenteditable="true"></div></div>
      <button type="submit" data-promptbox-submit-action><span id="arrow"></span></button>
      <button type="submit" data-promptbox-submit-action disabled id="disabled"></button>
      <button type="button" data-promptbox-submit-action id="stop"></button>
      <button type="button" id="options"></button>
      <div data-app-composer>
        <button type="submit" data-promptbox-submit-action id="other"></button>
      </div>
    </div>`;
  const $ = (id: string) => window.document.getElementById(id)!;
  let sends = 0;
  let hasReplies = true;
  const dispose = interceptSend($("bar") as unknown as HTMLElement, () => hasReplies, () => sends++);
  const click = (id: string) => {
    const event = new window.MouseEvent("click", { bubbles: true, cancelable: true });
    $(id).dispatchEvent(event);
    return !event.defaultPrevented;
  };
  const enter = (options = {}) => $("editor").dispatchEvent(
    new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...options }),
  );

  assert.equal(click("arrow"), false);
  assert.equal(enter(), false);
  assert.equal(enter({ repeat: true }), false);
  assert.equal(enter({ shiftKey: true }), true);
  assert.equal(enter({ metaKey: true }), true);
  assert.equal(enter({ isComposing: true }), true);
  for (const id of ["disabled", "stop", "options", "other"]) assert.equal(click(id), true);

  const menu = window.document.createElement("div");
  menu.setAttribute("data-promptbox-typeahead-menu", "");
  $("bar").after(menu);
  assert.equal(enter(), true);
  menu.remove();

  hasReplies = false;
  assert.equal(click("arrow"), true);
  assert.equal(enter(), true);
  hasReplies = true;
  dispose();
  assert.equal(click("arrow"), true);
  assert.equal(enter(), true);
  assert.equal(sends, 2);
});

const screenshot = { type: "localImage", path: "screenshot.png", name: "screenshot.png" } as const;
const nativeFile = { type: "localFile", path: "notes.txt", name: "notes.txt" } as const;
const mark: LineMark = {
  rowId: "row", text: "First paragraph", occurrence: 0, index: 0, vote: null,
  comment: "See screenshot", attachments: [screenshot], updatedAt: 0,
};
const saved: ComposerDraftSnapshot = {
  text: "Summary for Project",
  mentions: [{ kind: "project", projectId: "proj_test", label: "Project", from: 12, to: 19 }],
  attachments: [nativeFile],
};

function fakeComposer(initial: ComposerDraftSnapshot, send: (draft: ComposerDraftSnapshot) => void) {
  let draft = initial;
  const locks: boolean[] = [];
  const composer = {
    get draft() { return draft; },
    replace(next) {
      const replacement = typeof next === "function" ? next(draft) : next;
      draft = { ...replacement, attachments: replacement.attachments ?? draft.attachments };
    },
    setInputLock(active) { locks.push(active); },
    async submit() { send(draft); },
  } satisfies Pick<PluginComposerApi, "draft" | "replace" | "setInputLock" | "submit">;
  return { composer: composer as PluginComposerApi, locks };
}

test("submits the ordered comments, note, mentions, and both kinds of attachment once", async () => {
  const sent: ComposerDraftSnapshot[] = [];
  const { composer, locks } = fakeComposer(saved, (draft) => sent.push(draft));
  await submitReplies(composer, [mark, { ...mark, text: "Second paragraph", attachments: [] }]);

  assert.equal(sent.length, 1);
  const [draft] = sent;
  assert.equal(draft.text, [
    "My replies, line by line:",
    "> First paragraph\nComment: See screenshot\nAttached: screenshot.png (screenshot.png)",
    "> Second paragraph\nComment: See screenshot",
    "---",
    saved.text,
  ].join("\n\n"));
  assert.deepEqual(draft.attachments, [nativeFile, screenshot]);
  const [mention] = draft.mentions;
  assert.equal(draft.text.slice(mention.from, mention.to), "Project");
  assert.equal(mention.projectId, "proj_test");
  assert.deepEqual(locks, [true, false]);
});

test("submits a screenshot-only reply when the composer is empty", async () => {
  const { composer } = fakeComposer({ text: "", attachments: [], mentions: [] }, (draft) => {
    assert.equal(draft.text, "My replies, line by line:\n\n> First paragraph\nAttached: screenshot.png (screenshot.png)");
    assert.deepEqual(draft.attachments, [screenshot]);
  });
  await submitReplies(composer, [{ ...mark, comment: "" }]);
});

test("submits a comment-only reply without any main text or attachments", async () => {
  const sent: ComposerDraftSnapshot[] = [];
  const { composer } = fakeComposer({ text: "", attachments: [], mentions: [] }, (draft) => sent.push(draft));
  await submitReplies(composer, [{ ...mark, attachments: [] }]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, "My replies, line by line:\n\n> First paragraph\nComment: See screenshot");
  assert.deepEqual(sent[0].attachments, []);
});

test("restores the draft on failure and keeps a native file that finished uploading", async () => {
  const lateFile = { ...nativeFile, path: "late.txt", name: "late.txt" };
  const { composer, locks } = fakeComposer(saved, (draft) => {
    composer.replace({ ...draft, attachments: [...draft.attachments, lateFile] });
    throw new Error("Send rejected");
  });
  await assert.rejects(submitReplies(composer, [mark]), /Send rejected/);
  assert.deepEqual(composer.draft, { ...saved, attachments: [nativeFile, lateFile] });
  assert.deepEqual(locks, [true, false]);
});

test("does not submit if BB never applies the combined draft", async () => {
  const { composer, locks } = fakeComposer(saved, () => assert.fail("Unexpected submission"));
  composer.replace = () => {};

  await assert.rejects(submitReplies(composer, [mark]), /did not apply the combined draft/);
  assert.equal(composer.draft, saved);
  assert.deepEqual(locks, [true, false]);
});
