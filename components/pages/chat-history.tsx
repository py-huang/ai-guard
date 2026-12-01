"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { useConversationStore } from "@/store/conversation-store";
import { useWritingStore } from "@/store/writing-store";

type HistoryItem = {
  id: string;
  title: string;
  updatedAt: number;
  messages: Array<{ content: string }>;
  href: string;
  mode: "chat" | "writing";
  category?: "text" | "voice";
};

function dayLabel(timestamp: number) {
  const date = new Date(timestamp);
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (sameDay) {
    return "今天";
  }
  if (date.toDateString() === yesterday.toDateString()) {
    return "昨天";
  }
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

function timeLabel(timestamp: number) {
  return new Date(timestamp).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function ChatHistory() {
  const { ready: conversationsReady, conversations } = useConversationStore();
  const { ready: draftsReady, drafts } = useWritingStore();
  const [query, setQuery] = useState("");

  const grouped = useMemo(() => {
    const items: HistoryItem[] = [
      ...conversations.map((conversation) => ({
        id: conversation.id,
        title: conversation.title,
        updatedAt: conversation.updatedAt,
        // Blocked sentences are kept for parents only, so the child's search must not find them.
        messages: conversation.messages.filter((message) => !(message.role === "user" && message.blocked)),
        href: `/chat/${conversation.id}`,
        mode: "chat" as const,
        category: conversation.category,
      })),
      ...drafts.map((draft) => ({
        id: draft.id,
        title: draft.subject,
        updatedAt: draft.updatedAt,
        messages: draft.chat_history,
        href: `/theme/writing/${draft.id}`,
        mode: "writing" as const,
      })),
    ].sort((left, right) => right.updatedAt - left.updatedAt);
    const filtered = items.filter((item) => item.title.includes(query.trim()) || item.messages.some((message) => message.content.includes(query.trim())));
    const buckets = new Map<string, typeof filtered>();
    for (const item of filtered) {
      const key = dayLabel(item.updatedAt);
      buckets.set(key, [...(buckets.get(key) ?? []), item]);
    }
    return [...buckets.entries()];
  }, [conversations, drafts, query]);

  if (!conversationsReady || !draftsReady) {
    return <p className="px-8 py-10 text-[#8a968f]">載入對話紀錄中…</p>;
  }

  return (
    <section className="px-5 py-8 sm:px-10 lg:px-16">
      <h1 className="text-[32px] font-bold leading-[44px]">對話紀錄</h1>
      <p className="mt-1 text-[16px] font-normal leading-[26px] text-[#506058]">回到任何一次好奇，繼續你的探索。</p>

      <div className="mt-6 flex max-w-[860px] items-center gap-3">
        <input
          className="h-12 flex-1 rounded-full border border-[#dde3df] bg-white px-5 outline-none"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜尋問題或主題"
        />
        <span className="text-sm text-[#177049]">全部</span>
      </div>

      {conversations.length + drafts.length === 0 ? (
        <p className="mt-10 text-[#8a968f]">還沒有對話。按「新對話」開始後，紀錄會出現在這裡。</p>
      ) : (
        <div className="mt-8 max-w-[860px] space-y-8">
          {grouped.map(([label, items]) => (
            <section key={label}>
              <h2 className="mb-3 whitespace-nowrap text-sm text-[#8a968f]">{label}</h2>
              <ul className="space-y-3">
                {items.map((item) => (
                  <li key={`${item.mode}-${item.id}`}>
                    <Link className="flex items-center gap-4 whitespace-nowrap rounded-[22px] border border-[#edf0ee] bg-white px-5 py-4 hover:border-[#cfe8da]" href={item.href}>
                      <span className="w-12 shrink-0 text-sm text-[#8a968f]">{timeLabel(item.updatedAt)}</span>
                      <span className="min-w-0 flex-1 overflow-hidden font-medium">{item.title}</span>
                      <span className={item.mode === "writing" ? "shrink-0 rounded-full bg-[#ffe7d7] px-3 py-1 text-xs text-[#a35a2d]" : item.category === "voice" ? "shrink-0 rounded-full bg-[#ecf6ff] px-3 py-1 text-xs text-[#25324a]" : "shrink-0 rounded-full bg-[#ecf9f3] px-3 py-1 text-xs text-[#177049]"}>{item.mode === "writing" ? "作業模式" : item.category === "voice" ? "語音" : "文字"}</span>
                      <span aria-hidden="true">→</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </section>
  );
}
