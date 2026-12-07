// The one place the web app talks to the server.
import type { Me, User } from "@platform/shared";

// Gets the list of test users for the dev login screen.
export async function fetchDevUsers(): Promise<User[]> {
  const response = await fetch("/api/dev/users");
  return response.json();
}

// Asks the server who the given dev user is. Fails if the server refuses the login.
export async function fetchMe(userId: number): Promise<Me> {
  const response = await fetch("/api/me", { headers: { "x-dev-user-id": String(userId) } });
  if (!response.ok) throw new Error("Not signed in");
  return response.json();
}
