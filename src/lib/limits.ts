/** Limits shared by the server's validation and the browser's forms. */
export const MAX_TITLE = 300;
export const MAX_TAG = 50;
export const MAX_ICON = 32;
export const MAX_MOOD = 32;
export const MAX_SEARCH = 200;
export const MAX_INBOX_CONTENT = 2000;
export const MAX_FOCUS_MINUTES = 180;
export const MAX_RECURRENCE_INTERVAL = 365;
export const MAX_LESSON_SLUG = 100;
/** The HTML of one lesson. Keeps lists of lessons and backups at a manageable size. */
export const MAX_LESSON_CHARS = 500_000;

/** Below the 4.5 MB that Vercel accepts in one request. */
export const MAX_IMAGE_BYTES = 4_000_000;
export const MAX_IMAGE_MESSAGE = "Images can be up to 4 MB";
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];
export const IMAGE_TYPES_MESSAGE = "Only PNG, JPEG, GIF and WebP images are supported";

/** How many rows a list API returns when no limit is given, and the most a request can ask for. */
export const DEFAULT_LIST_LIMIT = 200;
export const MAX_LIST_LIMIT = 500;

/** Guests share the owner's database, so these keep them from filling it. */
export const MAX_ACTIVE_GUESTS = 50;
export const MAX_GUESTS_PER_ADDRESS = 3;
export const MAX_GUEST_ROWS = 100;
export const MAX_GUEST_HABIT_LOGS = 1000;
export const MAX_GUEST_BODY_CHARS = 20_000;
