"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { childSafeErrorMessage, isDisasterRumor, needsLiveSearch } from "@/lib/disaster-rumor";
import { looksLikeWriting } from "@/lib/writing-intent";
import { CHILD_BLOCK_REPLY, classifyUnsafeText } from "@/lib/content-safety";
import { IMAGE_ONLY_PROMPT } from "@/lib/image-prompt";
import { inspectSafety, maskPiiOriginal, toPiiPreview } from "@/lib/safety-inspect";
import { applyOutboundSocraticHint, stripSocraticInboundPrefix } from "@/lib/socratic";
import { replaceVaultTokensForChild } from "@/lib/vault-tokens";
import type { PiiPreview } from "@/lib/pii-preview";
import { useConversationStore } from "@/store/conversation-store";
import { useWritingStore } from "@/store/writing-store";
import type { GenerateWritingResponse } from "@/lib/writing";
import type { ConversationMessage, SafetyEvent, SafetyEventStatus } from "@/types/conversation";
import { ChatAiAvatar } from "@/components/chat-ai-avatar";
import { MarkdownMessage } from "@/components/markdown-message";
import { ChildOutlineButton } from "@/components/child-outline-button";
import { SpeakButton } from "@/components/speak-button";
import { ComposerAttach } from "@/components/composer-attach";
import { ProtectedBadge } from "@/components/protected-badge";
import { ProgressHint } from "@/components/progress-hint";
import { takePendingUpload } from "@/lib/pending-upload";
import { ImageBlockedCard, ImageParentApprovedCard, ImageParentDeclinedCard, ImageParentPendingCard, ImageReviewCard, ImageSoftScanPreview } from "@/components/pages/image-review-card";
import { VoiceAsk } from "@/components/pages/voice-ask";
import {
  ParentApprovedCard,
  ParentDeclinedCard,
  ParentPendingCard,
  ParentRevisionCard,
  PiiDetectedCard,
  PiiRewriteCard,
} from "@/components/pages/pii-guard-cards";
import { MAX_IMAGE_BYTES, pngDataUrl, redactImage, type ImageBlockReason } from "@/lib/safety-redact";

type GuardState = "none" | "detected" | "rewritten" | "parent-pending" | "parent-approved" | "parent-revision" | "parent-declined" | "image-review" | "image-blocked";

type ChatProps = {
  conversationId?: string;
};

export function Chat({ conversationId }: ChatProps) {
  const router = useRouter();
  const { ready, safetyResetAt, createConversation, getConversation, appendMessage, addSafetyEvent, updateSafetyEvent, setConversationCategory, renameConversation, removeConversation } = useConversationStore();
  const { addDraft } = useWritingStore();
  const [demoConversationId, setDemoConversationId] = useState(conversationId ?? "");
  const activeConversationId = conversationId || demoConversationId;
  const conversation = activeConversationId ? getConversation(activeConversationId) : undefined;
  const fileRef = useRef<HTMLInputElement>(null);

  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [guard, setGuard] = useState<GuardState>("none");
  const [preview, setPreview] = useState<PiiPreview | null>(null);
  const [rawDraft, setRawDraft] = useState("");
  const [imageScanning, setImageScanning] = useState(false);
  const [llmPrompt, setLlmPrompt] = useState("");
  const [originalImageUrl, setOriginalImageUrl] = useState("");
  const [redactedImageUrl, setRedactedImageUrl] = useState("");
  const [redactedImageBase64, setRedactedImageBase64] = useState("");
  const [imageChanged, setImageChanged] = useState(false);
  const [imageFields, setImageFields] = useState<string[]>([]);
  const [imageBlockReason, setImageBlockReason] = useState<ImageBlockReason | null>(null);
  const [safetyTouched, setSafetyTouched] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);

  const started = useRef(false);
  const pendingEventId = useRef<string | null>(null);
  const restoredConversationId = useRef<string | null>(null);
  const seenSafetyResetAt = useRef<number | undefined>(undefined);

  function recordEvent(type: SafetyEvent["type"], details: Partial<Pick<SafetyEvent, "originalText" | "maskedOriginal" | "safeText" | "fields" | "category" | "status" | "reason">> = {}) {
    if (!conversation) return "";
    const id = typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    addSafetyEvent(conversation.id, { id, type, createdAt: Date.now(), category: conversation.category, ...details });
    return id;
  }

  function resolvePending(status: SafetyEventStatus) {
    if (conversation && pendingEventId.current) {
      updateSafetyEvent(conversation.id, pendingEventId.current, { status });
      if (status === "cancelled" || status === "completed") pendingEventId.current = null;
    }
  }

  function askParent(isImage: boolean) {
    if (pendingEventId.current) resolvePending("cancelled");
    pendingEventId.current = recordEvent("pending", {
      category: isImage ? "image" : conversation?.category,
      originalText: isImage ? undefined : rawDraft,
      maskedOriginal: !isImage && preview ? maskPiiOriginal(rawDraft, preview.hits) : undefined,
      safeText: isImage ? undefined : preview?.safeText,
      fields: isImage ? imageFields : preview?.hits.map((hit) => hit.kind),
      status: "pending",
    });
    setGuard("parent-pending");
  }

  useEffect(() => {
    if (!ready || !conversation) return;
    if (restoredConversationId.current !== conversation.id) {
      restoredConversationId.current = conversation.id;
      pendingEventId.current = null;
      const event = [...(conversation.safetyEvents ?? [])].reverse().find(
        (item) => item.type === "pending" && item.status !== "cancelled" && item.status !== "completed",
      );
      if (event) {
        pendingEventId.current = event.id;
        if (event.category === "image") {
          // Restore a persisted review without restoring the discarded image.
          // eslint-disable-next-line react-hooks/set-state-in-effect
          setError("圖片不會儲存在紀錄中。回到對話後，請重新上傳圖片並再次進行安全檢查。");
        } else if (event.safeText) {
          setPreview({ safeText: event.safeText, hits: [], highlighted: [{ text: event.safeText, sensitive: false }] });
          setRawDraft(event.originalText ?? event.safeText);
        }
      }
    }
    const pending = conversation.safetyEvents?.find((item) => item.id === pendingEventId.current);
    if (!pending || pending.status === "cancelled" || pending.status === "completed") {
      if (pendingEventId.current) {
        pendingEventId.current = null;
        setGuard("none");
      }
      return;
    }
    if (pending.category === "image" && !redactedImageUrl) return;
    if (pending.status === "pending") setGuard("parent-pending");
    if (pending.status === "approved") setGuard("parent-approved");
    if (pending.status === "revision") setGuard("parent-revision");
    if (pending.status === "declined") setGuard("parent-declined");
  }, [ready, conversation, redactedImageUrl]);

  function clearImage() {
    if (originalImageUrl) {
      URL.revokeObjectURL(originalImageUrl);
    }
    setOriginalImageUrl("");
    setRedactedImageUrl("");
    setRedactedImageBase64("");
    setImageChanged(false);
    setImageFields([]);
    setImageBlockReason(null);
    if (fileRef.current) {
      fileRef.current.value = "";
    }
  }

  useEffect(() => {
    if (seenSafetyResetAt.current === undefined) {
      seenSafetyResetAt.current = safetyResetAt;
      return;
    }
    if (seenSafetyResetAt.current === safetyResetAt) {
      return;
    }
    seenSafetyResetAt.current = safetyResetAt;
    pendingEventId.current = null;
    setGuard("none");
    setPreview(null);
    setRawDraft("");
    setDraft("");
    setError("");
    setBusy(false);
    setImageScanning(false);
    setLlmPrompt("");
    setSafetyTouched(false);
    setVoiceOpen(false);
    clearImage();
  }, [safetyResetAt]);

  useEffect(() => {
    if (!ready || conversationId || started.current || typeof window === "undefined") {
      return;
    }

    started.current = true;
    const created = createConversation("新對話");
    setDemoConversationId(created.id);
  }, [conversationId, createConversation, ready]);

  useEffect(() => {
    if (!ready || !conversation || typeof window === "undefined") {
      return;
    }

    const pendingVoice = sessionStorage.getItem("ai-guard-pending-voice");
    if (pendingVoice) {
      sessionStorage.removeItem("ai-guard-pending-voice");
      setVoiceOpen(true);
      return;
    }

    const pending = sessionStorage.getItem("ai-guard-pending");
    if (!pending) {
      return;
    }

    sessionStorage.removeItem("ai-guard-pending");
    setDraft(pending);
    void startGuard(pending);
  }, [conversation?.id, ready]);

  useEffect(() => {
    if (!ready || !conversation) {
      return;
    }
    const pendingFile = takePendingUpload();
    if (pendingFile) {
      void onPickImage(pendingFile);
    }
  }, [conversation?.id, ready]);

  async function sendSafeText(
    text: string,
    options?: { protected?: boolean; hasImage?: boolean; llmText?: string; imageBase64?: string; imagePreview?: string; parentApprovedDemo?: boolean },
  ) {
    if (!conversation) {
      return;
    }

    const currentConversation = conversation;
    const promptForModel = options?.llmText?.trim() || llmPrompt.trim() || text;
    const imageBase64 = options?.imageBase64 || redactedImageBase64;
    const visibleText = stripSocraticInboundPrefix(text);
    const blocked = classifyUnsafeText(text);
    const isProtected = !options?.parentApprovedDemo && Boolean(options?.protected || safetyTouched || imageBase64);
    const pendingOriginal = conversation.safetyEvents?.find((event) => event.id === pendingEventId.current)?.originalText;
    const originalContent = isProtected && !options?.hasImage ? pendingOriginal ?? (preview?.hits.length ? rawDraft : undefined) : undefined;
    const userMessage: ConversationMessage = {
      role: "user",
      content: visibleText,
      ...(originalContent && originalContent !== visibleText ? { originalContent } : {}),
      ...(blocked ? { blocked: true } : {}),
      protected: isProtected,
      hasImage: options?.hasImage || Boolean(imageBase64),
      imagePreview: options?.imagePreview || (imageBase64 ? pngDataUrl(imageBase64) : undefined),
    };
    function finishUserMessage() {
      appendMessage(currentConversation.id, userMessage);
      if (currentConversation.title === "新對話" && !blocked) {
        renameConversation(currentConversation.id, visibleText.slice(0, 24));
      }
      setDraft("");
      setGuard("none");
      setPreview(null);
      setRawDraft("");
      setLlmPrompt("");
      setSafetyTouched(false);
      clearImage();
    }
    if (!options?.parentApprovedDemo) finishUserMessage();
    setBusy(true);
    setError("");

    if (blocked) {
      if (options?.parentApprovedDemo) finishUserMessage();
      recordEvent("critical", { originalText: visibleText, maskedOriginal: visibleText });
      resolvePending("completed");
      appendMessage(conversation.id, { role: "assistant", content: CHILD_BLOCK_REPLY, blocked: true });
      setBusy(false);
      return;
    }

    if (!options?.parentApprovedDemo && (options?.protected || (safetyTouched && (preview || imageChanged || imageFields.length > 0)))) {
      const pendingEvent = conversation.safetyEvents?.find((event) => event.id === pendingEventId.current);
      recordEvent("protected", {
        category: options?.hasImage ? "image" : conversation.category,
        originalText: options?.hasImage ? undefined : pendingEvent?.originalText ?? (preview?.hits.length ? rawDraft : undefined),
        maskedOriginal: options?.hasImage ? undefined : (preview ? maskPiiOriginal(rawDraft, preview.hits) : undefined) ?? pendingEvent?.maskedOriginal,
        safeText: options?.hasImage ? undefined : visibleText,
        fields: options?.hasImage ? imageFields : preview?.hits.map((hit) => hit.kind),
      });
    }
    if (!options?.parentApprovedDemo) resolvePending("completed");

    try {
      const history = [...conversation.messages, userMessage]
        .filter((message) => message.role === "user" || message.role === "assistant")
        .map((message) => ({ role: message.role, content: message.content }));
      history[history.length - 1] = { role: "user", content: promptForModel };

      const response = await fetch("/api/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          // The server owns the system prompt and re-checks every message; we only send turns.
          sessionId: conversation.id,
          messages: history,
          ...(options?.parentApprovedDemo ? { parentApprovedDemo: true } : {}),
          ...(imageBase64 ? { image: { mimeType: "image/png", data: imageBase64 } } : {}),
        }),
      });
      const data = (await response.json().catch(() => null)) as {
        choices?: { message?: { content?: string } }[];
        grounding?: { sources?: { title?: string }[] };
        blocked?: boolean;
        blockCategory?: string;
        error?: string;
      } | null;
      const content = data?.choices?.[0]?.message?.content?.trim();
      if (!response.ok || !content) {
        throw new Error(data?.error || "暫時無法回覆。");
      }
      if (data?.blocked) {
        // The server's own check stopped this turn (the page's inspect step did not): treat it like
        // any other block, so the parent is told.
        if (options?.parentApprovedDemo) {
          finishUserMessage();
          resolvePending("completed");
        }
        recordEvent("critical", { originalText: visibleText, maskedOriginal: visibleText, ...(data.blockCategory ? { reason: data.blockCategory } : {}) });
        appendMessage(conversation.id, { role: "assistant", content, blocked: true });
        return;
      }
      if (options?.parentApprovedDemo) {
        finishUserMessage();
        resolvePending("completed");
      }
      const sources = (data?.grounding?.sources ?? [])
        .map((source) => source.title?.trim())
        .filter((title): title is string => Boolean(title))
        .filter((title, index, list) => list.indexOf(title) === index)
        .slice(0, 4)
        .map((title) => ({ title }));
      appendMessage(conversation.id, {
        role: "assistant",
        content: replaceVaultTokensForChild(applyOutboundSocraticHint(content, promptForModel)),
        ...(sources.length ? { sources } : {}),
      });
    } catch (sendError) {
      setError(childSafeErrorMessage(sendError));
    } finally {
      setBusy(false);
    }
  }

  async function startGuard(text: string) {
    if (!conversation) {
      return;
    }

    setBusy(true);
    setError("");
    try {
      const result = await inspectSafety(conversation.id, text);
      if (result.blocked) {
        const maskedText = maskPiiOriginal(text, result.hits) ?? text;
        recordEvent("critical", { originalText: text, maskedOriginal: maskedText, ...(result.blockCategory ? { reason: result.blockCategory } : {}) });
        // Stored for the parent pages; the child's own screens show a placeholder for blocked lines.
        appendMessage(conversation.id, {
          role: "user",
          content: maskedText,
          ...(maskedText !== text ? { originalContent: text } : {}),
          blocked: true,
        });
        if (conversation.title === text.slice(0, 24)) renameConversation(conversation.id, "新對話");
        appendMessage(conversation.id, {
          role: "assistant",
          content: result.childMessage || CHILD_BLOCK_REPLY,
          blocked: true,
        });
        setDraft("");
        return;
      }

      if (result.hits.length === 0) {
        const isFirstTextMessage = conversation.messages.length === 0 && !redactedImageBase64;
        if (isFirstTextMessage && looksLikeWriting(text) && !needsLiveSearch(text) && !isDisasterRumor(text)) {
          let isThemeMode = false;
          try {
            const classifyResponse = await fetch("/api/theme/writing/classify", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ input: result.processedText }),
            });
            const classification = (await classifyResponse.json()) as { isThemeMode?: boolean };

            isThemeMode = classifyResponse.ok && classification.isThemeMode === true;
          } catch (classificationError) {
            console.error("Writing intent classification failed", classificationError);
          }

          if (isThemeMode) {
            try {
              const writingResponse = await fetch("/api/theme/writing/generate", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ input: result.processedText }),
              });
              const writingDraft = (await writingResponse.json()) as GenerateWritingResponse | { error?: string };

              if (!writingResponse.ok || !("theme_id" in writingDraft)) {
                throw new Error("error" in writingDraft ? writingDraft.error : "暫時無法開始寫作。 ");
              }

              addDraft(writingDraft, text);
              removeConversation(conversation.id);
              router.push(`/theme/writing/${writingDraft.theme_id}`);
              return;
            } catch (writingError) {
              setError(writingError instanceof Error ? writingError.message : "暫時無法開始寫作。 ");
              return;
            }
          }
        }

        await sendSafeText(text, {
          hasImage: Boolean(redactedImageBase64),
          llmText: result.processedText,
          imageBase64: redactedImageBase64 || undefined,
        });
        return;
      }

      setRawDraft(text);
      setPreview(toPiiPreview(text, result));
      setLlmPrompt(result.processedText);
      setSafetyTouched(true);
      setGuard("detected");
    } catch (inspectError) {
      setError(childSafeErrorMessage(inspectError));
    } finally {
      setBusy(false);
    }
  }

  function submitComposer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || busy || !conversation) {
      return;
    }
    void startGuard(text);
  }

  async function onPickImage(file: File | undefined) {
    if (!file || !conversation) {
      return;
    }

    if (file.size > MAX_IMAGE_BYTES) {
      setError("這張圖片超過 5MB，請換一張小一點的。");
      return;
    }

    if (pendingEventId.current && !redactedImageUrl) {
      const previous = conversation.safetyEvents?.find((event) => event.id === pendingEventId.current);
      resolvePending(previous?.status === "pending" ? "cancelled" : "completed");
    }

    if (originalImageUrl) {
      URL.revokeObjectURL(originalImageUrl);
    }

    const previewUrl = URL.createObjectURL(file);
    setOriginalImageUrl(previewUrl);
    setSafetyTouched(true);
    setImageScanning(true);
    setError("");
    const startedAt = Date.now();
    try {
      const result = await redactImage(conversation.id, file);
      const remaining = Math.max(0, 5000 - (Date.now() - startedAt));
      if (remaining > 0) {
        await new Promise((resolve) => window.setTimeout(resolve, remaining));
      }
      if (result.blocked) {
        recordEvent("critical", { category: "image" });
        URL.revokeObjectURL(previewUrl);
        setOriginalImageUrl("");
        setRedactedImageUrl("");
        setRedactedImageBase64("");
        setImageChanged(false);
        setImageFields(result.fields);
        setImageBlockReason(result.blockReason);
        setGuard("image-blocked");
        return;
      }
      setRedactedImageBase64(result.redactedPngBase64);
      setRedactedImageUrl(pngDataUrl(result.redactedPngBase64));
      setImageChanged(result.changed);
      setImageFields(result.fields);
      if (result.changed || result.fields.length > 0) {
        setGuard("image-review");
        return;
      }
      setGuard("none");
    } catch (redactError) {
      URL.revokeObjectURL(previewUrl);
      setOriginalImageUrl("");
      setError(redactError instanceof Error ? redactError.message : "現在沒辦法檢查這張圖片。");
    } finally {
      setImageScanning(false);
    }
  }

  if (!ready || !conversation) {
    return <p className="px-8 py-10 text-[#8a968f]">正在開始新對話…</p>;
  }

  if (voiceOpen) {
    return (
      <VoiceAsk
        onConfirm={(text) => {
          setVoiceOpen(false);
          void startGuard(text);
        }}
        onUseText={() => {
          setVoiceOpen(false);
          setConversationCategory(conversation.id, "text");
        }}
      />
    );
  }

  const composerLocked = guard === "detected" || guard === "rewritten" || guard === "parent-pending" || guard === "parent-approved" || guard === "parent-revision" || guard === "parent-declined" || guard === "image-review" || guard === "image-blocked";

  return (
    <section className="flex min-h-[calc(100dvh-72px)] flex-col px-5 pt-6 pb-0 sm:px-10 lg:px-16">
      <div className="mx-auto flex w-full max-w-[860px] flex-1 flex-col">
        {conversation.messages.length === 0 && guard === "none" && !imageScanning ? (
          <div className="pt-6">
            <h1 className="text-[28px] font-bold">想問什麼都可以先打字</h1>
            <p className="mt-2 text-[16px] font-normal leading-[26px] text-[#506058]">送出前會先檢查個人資料。家長同意後，也可以送出原始問題。</p>
          </div>
        ) : null}

        {guard === "parent-pending" ? <h1 className="pt-2 text-xl font-bold leading-[30px] text-[#13221b]">已經問家長囉</h1> : null}
        {guard === "rewritten" ? <h1 className="pt-2 text-xl font-bold leading-[30px] text-[#13221b]">安全版本已準備好</h1> : null}

        <div className={`mt-6 flex-1 space-y-5 ${guard === "image-review" || guard === "image-blocked" ? "pb-44" : "pb-28"}`}>
          {conversation.messages.map((message, index) =>
            message.role === "user" ? (
              <div className="ml-auto max-w-[520px] rounded-[24px] bg-[#eee6ff] px-5 py-4" key={`${message.content}-${index}`}>
                {message.protected ? (
                  <div className="mb-2">
                    <ProtectedBadge />
                  </div>
                ) : null}
                {message.imagePreview ? (
                  <img alt="" className="mb-3 max-h-40 w-full rounded-[16px] object-contain" src={message.imagePreview} />
                ) : message.hasImage ? (
                  <p className="mb-2 rounded-[16px] bg-white/70 px-3 py-2 text-sm text-[#177049]">已用安全圖片（紀錄不保存原圖）</p>
                ) : null}
                <p className="text-[17px] leading-8">{message.blocked ? "[BLOCKED]" : stripSocraticInboundPrefix(message.content)}</p>
              </div>
            ) : (
              <div className="flex max-w-[640px] gap-3" key={`${message.content}-${index}`}>
                <ChatAiAvatar />
                <div>
                  {message.blocked ? (
                    <p className="text-[17px] leading-8">{replaceVaultTokensForChild(stripSocraticInboundPrefix(message.content))}</p>
                  ) : (
                    <MarkdownMessage>{replaceVaultTokensForChild(stripSocraticInboundPrefix(message.content))}</MarkdownMessage>
                  )}
                  {message.blocked ? <p className="mt-2 text-sm text-[#c02d32]">這個問題沒有送給 AI。</p> : null}
                  {message.sources?.length ? (
                    <div className="mt-2 rounded-[16px] bg-[#f3f7f4] px-3 py-2 text-sm leading-6 text-[#506058]">
                      <p>有查過即時資料</p>
                      <ul className="mt-1 list-disc pl-5">
                        {message.sources.map((source) => (
                          <li key={source.title}>{source.title}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <SpeakButton showLabel text={replaceVaultTokensForChild(stripSocraticInboundPrefix(message.content))} />
                    {!message.blocked ? (
                      <>
                        <ChildOutlineButton disabled={busy || composerLocked} onClick={() => void startGuard("再說簡單一點")}>
                          再說簡單一點
                        </ChildOutlineButton>
                        <ChildOutlineButton disabled={busy || composerLocked} onClick={() => void startGuard("我想知道更多")}>
                          我想知道更多
                        </ChildOutlineButton>
                      </>
                    ) : null}
                  </div>
                </div>
              </div>
            )
          )}

          {imageScanning ? <ImageSoftScanPreview /> : null}

          {guard === "image-blocked" ? (
            <ImageBlockedCard
              reason={imageBlockReason}
              onReplace={() => {
                clearImage();
                setGuard("none");
                fileRef.current?.click();
              }}
            />
          ) : null}

          {guard === "image-review" && originalImageUrl && redactedImageUrl ? (
            <ImageReviewCard
              originalUrl={originalImageUrl}
              redactedUrl={redactedImageUrl}
              changed={imageChanged}
              fields={imageFields}
              onUseSafe={() => {
                const text = draft.trim() || IMAGE_ONLY_PROMPT;
                void sendSafeText(text, { protected: true, hasImage: true, imageBase64: redactedImageBase64 });
              }}
              onAskParent={() => askParent(true)}
              onReplace={() => {
                clearImage();
                setGuard("none");
                fileRef.current?.click();
              }}
            />
          ) : null}

          {guard === "detected" && preview ? (
            <PiiDetectedCard
              original={rawDraft}
              preview={preview}
              onRewrite={() => setGuard("rewritten")}
              onAskParent={() => askParent(false)}
              onEditSelf={() => {
                setDraft(rawDraft);
                setGuard("none");
              }}
            />
          ) : null}

          {guard === "rewritten" && preview ? (
            <PiiRewriteCard
              preview={preview}
              onPutBack={() => {
                setDraft(preview.safeText);
                setGuard("none");
              }}
              onAskParent={() => askParent(false)}
              onEditSelf={() => {
                setDraft(rawDraft);
                setGuard("none");
              }}
            />
          ) : null}

          {guard === "parent-pending" && redactedImageUrl ? (
            <ImageParentPendingCard
              fields={imageFields}
              onUseSafe={() => {
                const text = draft.trim() || IMAGE_ONLY_PROMPT;
                void sendSafeText(text, { protected: true, hasImage: true, imageBase64: redactedImageBase64 });
              }}
              onReplace={() => {
                resolvePending("cancelled");
                clearImage();
                setGuard("none");
                fileRef.current?.click();
              }}
              onAskElse={() => {
                resolvePending("cancelled");
                setDraft("");
                setGuard("none");
                setPreview(null);
                setSafetyTouched(false);
                clearImage();
              }}
              onDemoApprove={() => resolvePending("approved")}
              onDemoDecline={() => resolvePending("declined")}
            />
          ) : null}

          {guard === "parent-pending" && preview && !redactedImageUrl ? (
            <ParentPendingCard
              safeText={preview.safeText}
              canApprove={Boolean(conversation.safetyEvents?.find((event) => event.id === pendingEventId.current)?.originalText)}
              onUseSafe={() => { resolvePending("cancelled"); setGuard("rewritten"); }}
              onEdit={() => {
                resolvePending("cancelled");
                setDraft(rawDraft);
                setGuard("none");
              }}
              onAskElse={() => {
                resolvePending("cancelled");
                setDraft("");
                setGuard("none");
                setPreview(null);
                setSafetyTouched(false);
              }}
              onDemoApprove={() => resolvePending("approved")}
              onDemoRevise={() => resolvePending("revision")}
              onDemoDecline={() => resolvePending("declined")}
            />
          ) : null}

          {guard === "parent-approved" && redactedImageUrl ? (
            <ImageParentApprovedCard
              fields={imageFields}
              question={draft.trim() || undefined}
              onContinue={() => {
                const text = draft.trim() || IMAGE_ONLY_PROMPT;
                void sendSafeText(text, { protected: true, hasImage: true, imageBase64: redactedImageBase64 });
              }}
            />
          ) : null}

          {guard === "parent-approved" && preview && !redactedImageUrl ? (
            <ParentApprovedCard
              originalText={conversation.safetyEvents?.find((event) => event.id === pendingEventId.current)?.originalText}
              busy={busy}
              onContinue={() => void sendSafeText(rawDraft, { llmText: rawDraft, parentApprovedDemo: true })}
              onEdit={() => {
                resolvePending("completed");
                setDraft(rawDraft);
                setGuard("none");
              }}
              onAskElse={() => {
                resolvePending("completed");
                setDraft("");
                setGuard("none");
                setPreview(null);
                setSafetyTouched(false);
              }}
            />
          ) : null}

          {guard === "parent-revision" && preview && !redactedImageUrl ? (
            <ParentRevisionCard
              safeText={preview.safeText}
              onEdit={() => {
                resolvePending("completed");
                setDraft(rawDraft);
                setGuard("none");
              }}
              onUseSafe={() => { resolvePending("completed"); setGuard("rewritten"); }}
            />
          ) : null}

          {guard === "parent-revision" && redactedImageUrl ? (
            <section className="space-y-4 rounded-[24px] bg-[#fff0ee] p-6">
              <h2 className="text-xl font-bold">家長想請你再改一下</h2>
              <p className="text-sm leading-6 text-[#506058]">請換一張圖片，或改用文字提問。新內容會再次進行安全檢查。</p>
              <div className="flex flex-wrap gap-3">
                <button type="button" className="h-12 rounded-2xl bg-[#d63a37] px-4 font-medium text-white" onClick={() => { resolvePending("completed"); clearImage(); setGuard("none"); fileRef.current?.click(); }}>換一張圖片</button>
                <button type="button" className="h-12 rounded-2xl border border-[#d63a37] px-4 font-medium text-[#c02d32]" onClick={() => { resolvePending("completed"); clearImage(); setGuard("none"); }}>改用文字提問</button>
              </div>
            </section>
          ) : null}

          {guard === "parent-declined" && preview && !redactedImageUrl ? (
            <ParentDeclinedCard
              safeText={preview.safeText}
              onEdit={() => {
                resolvePending("completed");
                setDraft(rawDraft);
                setGuard("none");
              }}
              onAskElse={() => {
                resolvePending("completed");
                setDraft("");
                setGuard("none");
                setPreview(null);
                setSafetyTouched(false);
              }}
            />
          ) : null}

          {guard === "parent-declined" && redactedImageUrl ? (
            <ImageParentDeclinedCard
              question={draft.trim() || undefined}
              onReplace={() => {
                resolvePending("completed");
                clearImage();
                setGuard("none");
                fileRef.current?.click();
              }}
              onUseText={() => {
                resolvePending("completed");
                clearImage();
                setGuard("none");
              }}
            />
          ) : null}

          {busy ? <ProgressHint variant="card" messages={["正在檢查文字內容…", "正在想答案…", "快好了…"]} /> : null}
          {error ? <p className="text-[#c02d32]">{error}</p> : null}
        </div>

        {guard === "parent-pending" ? (
          <p className="mt-8 pb-6 text-xs font-medium leading-[19px] text-[#c02d32]">等待中的原問題不會送出；你仍可繼續探索其他內容。</p>
        ) : (
          <>
            {guard === "none" && originalImageUrl && redactedImageBase64 ? (
              <div className="mt-6 flex items-center gap-3 rounded-[18px] bg-[#ecf9f3] px-3 py-2">
                <img alt="" className="h-12 w-12 rounded-[12px] object-cover" src={originalImageUrl} />
                <p className="min-w-0 flex-1 text-sm text-[#177049]">這張圖沒有需要藏的資料，可以直接問。</p>
                <button className="text-sm text-[#c02d32]" onClick={clearImage} type="button">
                  移除
                </button>
              </div>
            ) : null}
            {/* Bottom dock (matches Figma "Composer/Bottom Dock"): composer plus the privacy note stay pinned together. */}
            <div className="sticky bottom-0 z-10 mt-8 bg-[#fffcf7] pb-9 pt-1">
            <form className="flex h-[66px] items-center gap-2 rounded-full border border-[#dde3df] bg-white py-[9px] pl-2 pr-[10px]" noValidate onSubmit={submitComposer}>
              <input
                ref={fileRef}
                className="hidden"
                type="file"
                accept="image/*"
                onChange={(event) => onPickImage(event.target.files?.[0])}
              />
              <ComposerAttach
                disabled={composerLocked || busy}
                onPickFile={(file) => void onPickImage(file)}
                onUnsupported={setError}
              />
              <input
                className="min-w-0 flex-1 bg-transparent text-[18px] outline-none placeholder:text-[#8a968f]"
                value={draft}
                disabled={composerLocked || busy}
                onChange={(event) => setDraft(event.target.value)}
                placeholder={
                  imageScanning
                    ? "圖片已加入，送出前我會先幫你檢查"
                    : guard === "none" && redactedImageBase64
                      ? "圖片已加入，可以直接問"
                    : guard === "image-review" || (guard === "parent-approved" && redactedImageUrl)
                    ? "圖片已加入，送出前我會先幫你檢查"
                    : guard === "image-blocked"
                      ? "這張圖片沒有送出，可以換一張再問"
                      : guard === "parent-revision"
                        ? "這裡有你的名字和學校，先不要送出"
                      : guard === "parent-declined"
                        ? "還不能送出，先完成上一步"
                    : composerLocked
                      ? "這裡有你的名字和學校，先不要送出"
                      : "想知道什麼？可以打字或用說的"
                }
                autoComplete="off"
              />
              <button
                aria-label="用聲音提問"
                className="grid size-12 place-items-center rounded-full text-[#c02d32] hover:bg-[#fff0ee] disabled:opacity-40"
                disabled={composerLocked || busy}
                onClick={() => setVoiceOpen(true)}
                title="用聲音提問"
                type="button"
              >
                <img alt="" aria-hidden="true" className="size-6" src="/discover/composer-microphone.svg" />
              </button>
              <button className="grid size-12 place-items-center rounded-full bg-[#d63a37] text-white disabled:bg-[#d7ddd9]" disabled={composerLocked || busy || !draft.trim()} type="submit" aria-label="送出問題">
                <img className="size-6 brightness-0 invert" src="/discover/composer-send.svg" alt="" />
              </button>
            </form>
            <p className="mt-1 pl-1 text-[11px] font-medium text-[#177049]">分享前會先檢查個人資料；家長同意後的原文會保存在對話紀錄中，原始照片不會保存。</p>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
