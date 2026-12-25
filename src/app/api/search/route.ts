import { handle, readQuery } from "@/lib/api";
import { search, searchQuerySchema } from "@/services/search";

export const GET = handle((request) => search(readQuery(request, searchQuerySchema).q));
