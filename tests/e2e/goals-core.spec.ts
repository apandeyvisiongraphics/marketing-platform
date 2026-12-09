import { expect, test, type APIRequestContext } from "@playwright/test";

/*
 * Slice 6-1: goals and quarter columns through the API (SPEC F15, SPEC:424-428, 480, 511-514; brief docs/briefs/6-goals.md
 * part 6-1, decisions 4, 9, 10). There is no screen yet, so every test talks to the server over HTTP.
 *
 * Expected behaviour:
 * - A new goal starts Not started ("not"), with an empty description, no brand, an empty metric and no KPIs.
 * - PATCH changes only the metric fields it sends.
 * - Goal and quarter writes need `goals` (ops yes, member no): "Your role can view goals but not change them. Ask Priyanka or Amit."
 * - PUT /api/settings/quarters/:id creates a missing quarter.
 * - Items and requests accept a real, not-deleted goal id; anything else is 400 "goalId: No goal has this id.".
 * - Deleting a goal hides it; linked items keep their goalId.
 */

// The texts these tests expect from the server.
const messages = {
  noGoalsPermission: "Your role can view goals but not change them. Ask Priyanka or Amit.",
  unknownGoal: "goalId: No goal has this id.",
  goalNotFound: "Goal not found.",
};

// The seeded dev users: the admin, an ops user with `goals` and a member without it.
const asha = { userName: "Asha Admin" };
const manu = { userName: "Manu Manager" };
const mira = { userName: "Mira Member" };

type StoredGoal = {
  id: number;
  title: string;
  quarter: string | null;
  gstatus: string;
  desc: string;
  brand: string | null;
  metric: { name: string | null; unit: string; dir: string; base: number | null; target: number | null; current: number | null };
  kpiIds: number[];
};

// Makes a title no other test or run uses.
function uniqueTitle(what: string) {
  return `e2e goals core ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

// Makes a far-future quarter code (years 3000-8999) that no other test or run uses.
function uniqueQuarter() {
  return `${3000 + Math.floor(Math.random() * 6000)}-Q${1 + Math.floor(Math.random() * 4)}`;
}

// The request headers that make an API call as the given seeded user.
async function headersFor(request: APIRequestContext, userName: string) {
  const users: { id: number; name: string }[] = await (await request.get("/api/dev/users")).json();
  return { "x-dev-user-id": String(users.find((user) => user.name === userName)!.id) };
}

// Reads the team member id linked to the given seeded user.
async function findOwnMemberId(request: APIRequestContext, userName: string): Promise<number> {
  const me = await (await request.get("/api/me", { headers: await headersFor(request, userName) })).json();
  return me.memberId;
}

// Creates a new quarter column as Manu and returns its code, so a goal has a quarter that is in the list.
async function createQuarter(request: APIRequestContext): Promise<string> {
  const quarter = uniqueQuarter();
  const response = await request.put(`/api/settings/quarters/${quarter}`, { headers: await headersFor(request, manu.userName), data: {} });
  expect(response.status(), await response.text()).toBe(200);
  return quarter;
}

// Creates a goal as Manu in a new quarter, owned by Manu, and returns it.
async function createGoal(request: APIRequestContext, title: string): Promise<StoredGoal> {
  const quarter = await createQuarter(request);
  const owner = await findOwnMemberId(request, manu.userName);
  const response = await request.post("/api/goals", { headers: await headersFor(request, manu.userName), data: { title, quarter, owner } });
  expect(response.status(), await response.text()).toBe(201);
  return response.json();
}

// Lists the goals as the given user.
async function listGoals(request: APIRequestContext, userName = manu.userName): Promise<StoredGoal[]> {
  const response = await request.get("/api/goals", { headers: await headersFor(request, userName) });
  expect(response.status(), await response.text()).toBe(200);
  return response.json();
}

// Changes a goal as Manu and returns the server's answer.
async function patchGoal(request: APIRequestContext, id: number, data: object) {
  return request.patch(`/api/goals/${id}`, { headers: await headersFor(request, manu.userName), data });
}

// Adds a one-off task as Asha with the given goalId and returns the server's answer.
async function postTask(request: APIRequestContext, goalId: number | string) {
  return request.post("/api/items", {
    headers: await headersFor(request, asha.userName),
    data: { kind: "task", title: uniqueTitle("task"), goalId, actType: "c_blog" },
  });
}

// Adds a pipeline request as Asha with the given goalId and returns the server's answer.
async function postRequest(request: APIRequestContext, goalId: number | string) {
  return request.post("/api/requests", {
    headers: await headersFor(request, asha.userName),
    data: { title: uniqueTitle("request"), priority: "medium", goalId },
  });
}

test.describe("Goals through the API (F15, slice 6-1)", () => {
  test("a new goal starts not started with an empty description, no brand, an empty metric and no KPIs", async ({ request }) => {
    const title = uniqueTitle("create");
    const goal = await createGoal(request, title);

    expect(goal).toMatchObject({
      title,
      gstatus: "not",
      desc: "",
      brand: null,
      metric: { name: null, base: null, target: null, current: null },
      kpiIds: [],
    });
  });

  test("changing one metric field keeps the other metric fields, and the goal is listed", async ({ request }) => {
    const goal = await createGoal(request, uniqueTitle("metric"));

    const targetSaved = await patchGoal(request, goal.id, { metric: { target: 100 } });
    expect(targetSaved.status(), await targetSaved.text()).toBe(200);
    const currentSaved = await patchGoal(request, goal.id, { metric: { current: 40 } });
    expect(currentSaved.status(), await currentSaved.text()).toBe(200);

    expect((await currentSaved.json()).metric).toEqual({ ...goal.metric, target: 100, current: 40 });
    const listed = (await listGoals(request)).find((stored) => stored.id === goal.id);
    expect(listed?.metric).toEqual({ ...goal.metric, target: 100, current: 40 });
  });

  test("a member without goals can list goals but cannot create, change or delete one", async ({ request }) => {
    const goal = await createGoal(request, uniqueTitle("member refused"));
    const miraHeaders = await headersFor(request, mira.userName);

    const created = await request.post("/api/goals", { headers: miraHeaders, data: { title: uniqueTitle("by member"), quarter: goal.quarter } });
    const changed = await request.patch(`/api/goals/${goal.id}`, { headers: miraHeaders, data: { title: uniqueTitle("renamed") } });
    const deleted = await request.delete(`/api/goals/${goal.id}`, { headers: miraHeaders });

    for (const response of [created, changed, deleted]) {
      expect(response.status()).toBe(403);
      expect((await response.json()).error).toBe(messages.noGoalsPermission);
    }
    const listed = (await listGoals(request, mira.userName)).find((stored) => stored.id === goal.id);
    expect(listed?.title).toBe(goal.title);
  });

  test("a deleted goal is no longer listed and cannot be changed, but linked work keeps its goal", async ({ request }) => {
    const goal = await createGoal(request, uniqueTitle("delete"));
    const task = await postTask(request, goal.id);
    expect(task.status(), await task.text()).toBe(201);
    const taskId = (await task.json()).id;

    const deleted = await request.delete(`/api/goals/${goal.id}`, { headers: await headersFor(request, manu.userName) });
    expect(deleted.status(), await deleted.text()).toBe(200);

    expect((await listGoals(request)).map((stored) => stored.id)).not.toContain(goal.id);
    const changed = await patchGoal(request, goal.id, { title: uniqueTitle("after delete") });
    expect(changed.status()).toBe(404);
    expect((await changed.json()).error).toBe(messages.goalNotFound);
    const item = await (await request.get(`/api/items/${taskId}`, { headers: await headersFor(request, asha.userName) })).json();
    expect(item.goalId).toBe(goal.id);
  });
});

test.describe("Quarter columns through the API (F15, slice 6-1)", () => {
  test("a new quarter is created and listed in settings", async ({ request }) => {
    const quarter = await createQuarter(request);

    const settings = await (await request.get("/api/settings", { headers: await headersFor(request, manu.userName) })).json();
    expect(settings.quarters).toContainEqual({ id: quarter, hidden: false, archived: false });
  });

  test("a quarter code that is not YYYY-Qn is refused", async ({ request }) => {
    const response = await request.put("/api/settings/quarters/Q5-2026", { headers: await headersFor(request, manu.userName), data: {} });

    expect(response.status()).toBe(400);
  });

  test("a member without goals cannot change a quarter column", async ({ request }) => {
    const quarter = uniqueQuarter();
    const response = await request.put(`/api/settings/quarters/${quarter}`, {
      headers: await headersFor(request, mira.userName),
      data: { hidden: true },
    });

    expect(response.status()).toBe(403);
    expect((await response.json()).error).toBe(messages.noGoalsPermission);
    const settings = await (await request.get("/api/settings", { headers: await headersFor(request, mira.userName) })).json();
    expect(settings.quarters.map((stored: { id: string }) => stored.id)).not.toContain(quarter);
  });
});

test.describe("Work linked to a real goal (slice 6-1, decision 4)", () => {
  test("an item created with a goal id keeps it", async ({ request }) => {
    const goal = await createGoal(request, uniqueTitle("item link"));

    const response = await postTask(request, goal.id);

    expect(response.status(), await response.text()).toBe(201);
    expect((await response.json()).goalId).toBe(goal.id);
  });

  test("a request created with a goal id keeps it", async ({ request }) => {
    const goal = await createGoal(request, uniqueTitle("request link"));

    const response = await postRequest(request, goal.id);

    expect(response.status(), await response.text()).toBe(201);
    expect((await response.json()).goalId).toBe(goal.id);
  });

  test("an item or request with an unknown goal id is refused", async ({ request }) => {
    const unknownGoalId = 2_000_000_000;

    for (const response of [await postTask(request, unknownGoalId), await postRequest(request, unknownGoalId)]) {
      expect(response.status()).toBe(400);
      expect((await response.json()).error).toBe(messages.unknownGoal);
    }
  });
});
