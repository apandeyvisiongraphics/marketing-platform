// The one place the web app talks to the server.
import type { ApiError, Me, Member, MemberUpdate, User } from "@platform/shared";

// Builds the header that tells the server which dev user is making the request.
function devUserHeaders(userId: number): Record<string, string> {
  return { "x-dev-user-id": String(userId) };
}

// Reads the server's answer, or throws its `error` text so the screen can show it.
async function readResponse<Body>(response: Response): Promise<Body> {
  if (!response.ok) {
    const body: ApiError = await response.json();
    throw new Error(body.error);
  }
  return response.json();
}

// Gets the list of test users for the dev login screen.
export async function fetchDevUsers(): Promise<User[]> {
  const response = await fetch("/api/dev/users");
  return response.json();
}

// Asks the server who the given dev user is. Fails if the server refuses the login.
export async function fetchMe(userId: number): Promise<Me> {
  const response = await fetch("/api/me", { headers: devUserHeaders(userId) });
  if (!response.ok) throw new Error("Not signed in");
  return response.json();
}

// Gets every team member, including those removed from the team, for the Team page.
export async function fetchAllMembers(userId: number): Promise<Member[]> {
  const response = await fetch("/api/members?all=true", { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Changes a team member's email or active flag (admin only) and returns the saved member.
export async function updateMember(userId: number, memberId: number, update: MemberUpdate): Promise<Member> {
  const response = await fetch(`/api/members/${memberId}`, {
    method: "PATCH",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(update),
  });
  return readResponse(response);
}
