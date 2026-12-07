import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { experimental_VoiceInputTextarea as VoiceInputTextarea } from "@get-bb/plugin-sdk/app";

interface CommentInput {
  id: number;
  threadId: string;
  container: HTMLElement;
  value: string;
  onActiveChange(active: boolean): void;
  onClose(): void;
}

let current: CommentInput | null = null;
let nextId = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const snapshot = () => current;
const notify = () => listeners.forEach((listener) => listener());

/** A fresh session cancels voice input when the comment closes or changes. */
export function openCommentInput(input: Omit<CommentInput, "id">): void {
  current = { ...input, id: ++nextId };
  notify();
}

export function closeCommentInput(): void {
  current = null;
  notify();
}

export function commentInputValue(): string {
  return current?.value ?? "";
}

function CommentInputView({ input }: { input: CommentInput }) {
  const [value, setValue] = useState(input.value);
  const focusInput = useCallback((textarea: HTMLTextAreaElement | null) => {
    if (textarea !== null) {
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    }
  }, []);
  return <VoiceInputTextarea
    className="lr-textarea"
    rows={3}
    placeholder="Comment on this line. Paste or drop files here"
    aria-label="Comment on this line"
    value={value}
    ref={focusInput}
    onValueChange={(next) => {
      if (current !== input) return;
      input.value = next;
      setValue(next);
    }}
    onVoiceInputActiveChange={(active) => {
      if (current === input) input.onActiveChange(active);
    }}
  />;
}

/** Keep the host's React providers by rendering from the owning composer. */
export function CommentInputPortal({ threadId }: { threadId: string | null }) {
  const input = useSyncExternalStore(subscribe, snapshot);
  useEffect(() => {
    if (input === null || input.threadId !== threadId) return;
    return () => { if (current === input) input.onClose(); };
  }, [input, threadId]);
  if (input === null || input.threadId !== threadId) return null;
  return createPortal(<CommentInputView key={input.id} input={input} />, input.container);
}
