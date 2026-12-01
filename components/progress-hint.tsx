"use client";

import { useEffect, useState } from "react";

const STEP_MS = 1800;

export function ProgressHint({
  messages,
  className = "",
  variant = "inline",
}: {
  messages: readonly string[];
  className?: string;
  variant?: "inline" | "card";
}) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const startedAt = Date.now();
    const timer = window.setInterval(() => setElapsed(Date.now() - startedAt), 200);
    return () => window.clearInterval(timer);
  }, []);

  const message = messages[Math.min(messages.length - 1, Math.floor(elapsed / STEP_MS))];

  if (variant === "card") {
    return (
      <section
        className={`mx-auto flex h-[320px] w-full max-w-[520px] flex-col items-center rounded-[28px] border border-solid border-[#dde3df] bg-[#ecf9f3] px-10 pt-[54px] shadow-[0_4px_4px_rgba(0,0,0,0.25)] ${className}`}
        role="status"
      >
        <div className="relative size-[120px] shrink-0 overflow-hidden">
          <img alt="" aria-hidden="true" className="absolute left-0 top-0 max-w-none origin-top-left scale-[1.25]" height={96} src="/safety/illustration-system-spark.svg" width={96} />
        </div>
        <p className="mt-4 text-center text-lg font-medium leading-7 text-[#13221b]">{message}</p>
        <div className="mt-5 h-1 w-full max-w-[360px] overflow-hidden rounded-[2px] bg-[#cfe8dc]">
          <div className="ag-soft-scan-line h-full w-full rounded-[2px] bg-[#2ea56f]" />
        </div>
        <p className="mt-5 text-center text-[13px] font-normal leading-[22px] text-[#506058]">問題還沒有送給 AI</p>
      </section>
    );
  }

  return (
    <div className={`flex w-full max-w-[320px] flex-col gap-1.5 ${className}`} role="status">
      <p className="text-[#506058]">{message}</p>
      <div className="h-1 overflow-hidden rounded-[2px] bg-[#cfe8dc]" aria-hidden="true">
        <div className="ag-soft-scan-line h-full w-full rounded-[2px] bg-[#2ea56f]" />
      </div>
    </div>
  );
}
