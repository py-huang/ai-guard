"use client";

import Link from "next/link";
import { RotateCcw } from "lucide-react";

import { useConversationStore } from "@/store/conversation-store";

const iconButtonClass = "grid size-10 shrink-0 place-items-center rounded-full text-[#c02d32]";

/** Reset + bell, same size and red stroke as the notification icon. */
export function MobileHeaderActions() {
  const { resetSafetyEvents } = useConversationStore();

  function resetDemo() {
    resetSafetyEvents();
  }

  return (
    <div className="flex shrink-0 items-center">
      <button
        aria-label="重置示範狀態"
        className={iconButtonClass}
        onClick={resetDemo}
        type="button"
      >
        <RotateCcw aria-hidden="true" className="size-5" strokeWidth={1.8} />
      </button>
      <Link className={iconButtonClass} href="/mobile/notify/" aria-label="通知">
        <img src="/mobile/nav-notification-action.svg" width="20" height="20" alt="" aria-hidden="true" />
      </Link>
    </div>
  );
}
