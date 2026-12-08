// The one place the web app talks to the server.
import type {
  ApiError,
  Item,
  ItemCreate,
  ItemDetail,
  ItemUpdate,
  LegacyLookup,
  Me,
  Member,
  MemberUpdate,
  Settings,
  User,
} from "@platform/shared";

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

// Gets the settings lists (work types, brands, activity types, content types…) for the item screens.
export async function fetchSettings(userId: number): Promise<Settings> {
  const response = await fetch("/api/settings", { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Gets every team member, removed ones too, so old work still shows its owner's name.
export async function fetchMembers(userId: number): Promise<Member[]> {
  const response = await fetch("/api/members?all=true", { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Gets the work items that are not archived, for the Work plan and Projects lists.
export async function fetchItems(userId: number): Promise<Item[]> {
  const response = await fetch("/api/items?archived=false", { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Gets one item with its history, for the drawer.
export async function fetchItem(userId: number, itemId: number): Promise<ItemDetail> {
  const response = await fetch(`/api/items/${itemId}`, { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Creates a routine, one-off task or project (F2) and returns it with its history.
export async function createItem(userId: number, item: ItemCreate): Promise<ItemDetail> {
  const response = await fetch("/api/items", {
    method: "POST",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(item),
  });
  return readResponse(response);
}

// Saves only the given fields of an item (F3, F4) and returns the item as the server saved it.
export async function updateItem(userId: number, itemId: number, changes: ItemUpdate): Promise<ItemDetail> {
  const response = await fetch(`/api/items/${itemId}`, {
    method: "PATCH",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(changes),
  });
  return readResponse(response);
}

// Finds the new id of an item from its old artifact id (`it-…`), so old links keep working (F49).
export async function findItemIdByLegacyId(userId: number, legacyId: string): Promise<number> {
  const response = await fetch(`/api/legacy/items/${encodeURIComponent(legacyId)}`, { headers: devUserHeaders(userId) });
  const found: LegacyLookup = await readResponse(response);
  return found.id;
}
