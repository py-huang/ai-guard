export type ConversationSource = {
  title: string;
};

export type ConversationCategory = "text" | "voice";

/** Where the conversation happened. Missing means the web chat (older saved data). */
export type ConversationChannel = "web" | "watch";

export type SafetyEventStatus = "pending" | "approved" | "revision" | "declined" | "cancelled" | "completed";

export type SafetyEvent = {
  id: string;
  type: "critical" | "pending" | "protected";
  createdAt: number;
  category: ConversationCategory | "image";
  originalText?: string;
  maskedOriginal?: string;
  safeText?: string;
  fields?: string[];
  /** Content-safety category behind a critical event, e.g. "bullied". */
  reason?: string;
  status?: SafetyEventStatus;
  read?: boolean;
  acknowledged?: boolean;
};

export type ConversationMessage = {
  role: "user" | "assistant" | "system-note";
  content: string;
  /** The child's own words before PII masking. Only the parent detail page shows it. */
  originalContent?: string;
  protected?: boolean;
  blocked?: boolean;
  hasImage?: boolean;
  imagePreview?: string;
  sources?: ConversationSource[];
};

export type Conversation = {
  id: string;
  title: string;
  updatedAt: number;
  category: ConversationCategory;
  channel?: ConversationChannel;
  /** Length of a voice call in seconds. Only set for watch calls. */
  durationSec?: number;
  topic?: string;
  messages: ConversationMessage[];
  safetyEvents?: SafetyEvent[];
};
