import { signupOpen } from "@/modules/staff/staffAuth";

export const dynamic = "force-dynamic";

// Public: whether the login screen shows "Create account".
export function GET() {
  return Response.json({ signupOpen: signupOpen() });
}
