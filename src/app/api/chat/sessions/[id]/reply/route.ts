import { handle } from "@/lib/api";
import { getLatestChatMessage } from "../../../_lib/sessions";

/** The newest message of a chat, for following a running reply without reloading the whole chat. */
export const GET = handle<{ id: string }>((_, { id }) => getLatestChatMessage(id));
