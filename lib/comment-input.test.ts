import assert from "node:assert/strict";
import { test } from "node:test";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import ts from "typescript";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";

// Node strips TypeScript but needs a JSX transform for the portal component.
registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith(".tsx")) return nextLoad(url, context);
    return {
      format: "module", shortCircuit: true,
      source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext },
      }).outputText,
    };
  },
});

test("voice comments block saving, keep transcripts editable, and cancel without leaking to another line", async () => {
  const window = new Window();
  const globals = globalThis as Record<string, unknown>;
  const originals = new Map<string, PropertyDescriptor | undefined>();
  const install = (key: string, value: unknown) => {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };
  for (const key of ["document", "localStorage", "Node", "Element", "HTMLElement", "HTMLTextAreaElement", "MutationObserver", "DOMRect", "getComputedStyle"]) {
    const value = (window as unknown as Record<string, unknown>)[key];
    install(key, typeof value === "function" && key === "getComputedStyle" ? value.bind(window) : value);
  }
  install("window", window);
  install("IS_REACT_ACT_ENVIRONMENT", true);
  type VoiceProps = {
    value: string; ref: React.Ref<HTMLTextAreaElement>;
    onValueChange(value: string): void;
    onVoiceInputActiveChange(active: boolean): void;
  };
  let voice: VoiceProps;
  let cancellations = 0;
  function HostVoiceInput(props: VoiceProps) {
    voice = props;
    React.useEffect(() => () => { cancellations++; props.onVoiceInputActiveChange(false); }, []);
    return React.createElement("div", null,
      React.createElement("textarea", { ref: props.ref, value: props.value, onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => props.onValueChange(event.target.value) }),
      React.createElement("button", { type: "button" }, "Microphone"));
  }
  install("__bbPluginRuntime", { react: React, pluginSdkApp: { experimental_VoiceInputTextarea: HostVoiceInput } });
  const { CommentInputPortal, commentInputValue } = await import("./comment-input.tsx");
  const { mountLineControls } = await import("../content.ts");
  const { marksStore } = await import("./marks.ts");
  window.document.body.innerHTML = `<div data-timeline-row-id="thr_voice:assistant:1"><div data-markdown-preview><p id="first">First line</p><p id="second">Second line</p></div></div><div id="react"></div>`;
  for (const element of window.document.querySelectorAll("[data-markdown-preview], p")) {
    element.getBoundingClientRect = () => new window.DOMRect(20, 20, 500, 30);
  }
  const root = createRoot(window.document.getElementById("react") as unknown as HTMLElement);
  const signal = new AbortController();
  const dispose = mountLineControls(signal.signal);
  const click = async (element: Element) => {
    await React.act(async () => { flushSync(() => element.dispatchEvent(new window.MouseEvent("click", { bubbles: true }))); });
  };
  const button = (label: string) => Array.from(window.document.querySelectorAll("button")).find((node) => node.textContent === label)!;
  const open = async (id: string) => {
    window.document.getElementById(id)!.dispatchEvent(new window.PointerEvent("pointerover", { bubbles: true }));
    await click(window.document.querySelector('[data-kind="comment"]') as unknown as Element);
  };
  try {
    await React.act(async () => { root.render(React.createElement(CommentInputPortal, { threadId: "thr_voice" })); });
    await open("first");
    assert.ok(window.document.querySelector(".lr-editor textarea"));
    await React.act(async () => { voice.onVoiceInputActiveChange(true); });
    assert.equal(button("Save").disabled, true);
    window.document.querySelector("textarea")!.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    assert.equal(marksStore().forThread("thr_voice").length, 0);
    await open("second");
    assert.equal(cancellations, 0, "switching lines is blocked during recording");
    await React.act(async () => { voice.onValueChange("Dictated text"); voice.onVoiceInputActiveChange(false); });
    assert.equal(button("Save").disabled, false);
    assert.equal(commentInputValue(), "Dictated text");
    assert.equal(marksStore().forThread("thr_voice").length, 0, "transcript is not submitted or saved automatically");
    await React.act(async () => { voice.onValueChange("Edited dictated text"); });
    await click(button("Save") as unknown as Element);
    assert.equal(marksStore().forThread("thr_voice")[0]?.comment, "Edited dictated text");
    await open("first");
    await React.act(async () => { voice.onVoiceInputActiveChange(true); });
    const stale = voice;
    await click(button("Cancel") as unknown as Element);
    assert.equal(window.document.querySelector(".lr-editor textarea"), null);
    await open("second");
    await React.act(async () => { stale.onValueChange("Late transcript"); stale.onVoiceInputActiveChange(true); });
    assert.equal(commentInputValue(), "");
    assert.equal(button("Save").disabled, false);
    await React.act(async () => { voice.onValueChange("Second comment"); });
    await click(button("Microphone") as unknown as Element);
    button("Microphone").dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    assert.equal(window.document.querySelector(".lr-editor")!.hasAttribute("hidden"), false, "Enter on voice controls does not save");
    await click(button("Remove") as unknown as Element);
    assert.equal(marksStore().forThread("thr_voice").length, 1);
    await open("second");
    await React.act(async () => { voice.onVoiceInputActiveChange(true); });
    await React.act(async () => { root.render(React.createElement(CommentInputPortal, { threadId: "thr_other" })); });
    assert.equal(window.document.querySelector(".lr-editor")!.hasAttribute("hidden"), true, "leaving the thread closes the recording editor");
    await React.act(async () => { root.render(React.createElement(CommentInputPortal, { threadId: "thr_voice" })); });
    await open("second");
    await React.act(async () => { voice.onVoiceInputActiveChange(true); signal.abort(); });
    assert.equal(window.document.querySelector(".lr-layer"), null);
    assert.ok(cancellations >= 4);
  } finally {
    await React.act(async () => { dispose(); root.unmount(); });
    await window.happyDOM.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globals[key];
    }
  }
});
