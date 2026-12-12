import { tokenRequest } from '@/lib/mcp/oauth/http';
export function POST(request: Request) {
  return tokenRequest(request, true);
}
