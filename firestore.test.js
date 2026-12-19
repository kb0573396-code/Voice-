const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_jarvis_01";
const BOB_UID = "bob_jarvis_02";

const [emulatorHost, emulatorPortStr] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085").split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

before(async () => {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

test("Unauthenticated users cannot read or write any JARVIS vault collection", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(unauthDb.collection(`users/${ALICE_UID}/memories`).get());
  await assertFails(unauthDb.collection(`users/${ALICE_UID}/notes`).get());
  await assertFails(unauthDb.collection(`users/${ALICE_UID}/reminders`).get());
  await assertFails(unauthDb.collection(`users/${ALICE_UID}/conversations`).get());
});

test("Owner can create, list, update, and delete conversations and messages", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const now = new Date(Date.now() - 2000);
  const convRef = aliceDb.collection(`users/${ALICE_UID}/conversations`).doc("conv_1");

  await assertSucceeds(
    convRef.set({
      userId: ALICE_UID,
      title: "Morning Briefing",
      lastMessagePreview: "Good morning, sir.",
      languageCode: "AUTO",
      messageCount: 1,
      createdAt: now,
      updatedAt: now,
    })
  );

  // Empty/non-empty list query aligns with allow list: if isOwner(userId)
  await assertSucceeds(aliceDb.collection(`users/${ALICE_UID}/conversations`).get());

  // Partial update preserves immutable createdAt & userId
  await assertSucceeds(
    convRef.update({
      lastMessagePreview: "Updated preview",
      messageCount: 2,
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // Reject immutable createdAt modification
  await assertFails(
    convRef.update({
      createdAt: new Date(Date.now() - 300),
      updatedAt: new Date(Date.now() - 300),
    })
  );

  // Reject @DocumentId `id` leakage
  await assertFails(
    aliceDb.collection(`users/${ALICE_UID}/conversations`).doc("conv_2").set({
      id: "conv_2",
      userId: ALICE_UID,
      title: "Bad Payload",
      lastMessagePreview: "",
      languageCode: "ENGLISH",
      messageCount: 0,
      createdAt: now,
      updatedAt: now,
    })
  );

  // Messages create & immutable update denial
  const msgRef = convRef.collection("messages").doc("msg_1");
  await assertSucceeds(
    msgRef.set({
      userId: ALICE_UID,
      conversationId: "conv_1",
      role: "USER",
      content: "Hey JARVIS, কেমন আছো?",
      languageTag: "bn",
      createdAt: now,
    })
  );
  await assertFails(msgRef.update({ content: "Tampered" }));
});

test("Owner can CRUD memories, notes, and reminders; cross-user access is denied", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  const now = new Date(Date.now() - 2000);

  const memRef = aliceDb.collection(`users/${ALICE_UID}/memories`).doc("mem_1");
  await assertSucceeds(
    memRef.set({
      userId: ALICE_UID,
      title: "Preferred Language",
      content: "Bengali and English",
      category: "LANGUAGE",
      consented: true,
      createdAt: now,
      updatedAt: now,
    })
  );
  await assertFails(bobDb.collection(`users/${ALICE_UID}/memories`).doc("mem_1").get());
  await assertFails(bobDb.collection(`users/${ALICE_UID}/memories`).get());

  const noteRef = aliceDb.collection(`users/${ALICE_UID}/notes`).doc("note_1");
  await assertSucceeds(
    noteRef.set({
      userId: ALICE_UID,
      title: "Project Plan",
      body: "Complete Phase 1 build",
      createdAt: now,
      updatedAt: now,
    })
  );
  await assertSucceeds(
    noteRef.update({
      title: "Project Plan v2",
      body: "Updated body",
      updatedAt: new Date(Date.now() - 500),
    })
  );

  const remRef = aliceDb.collection(`users/${ALICE_UID}/reminders`).doc("rem_1");
  await assertSucceeds(
    remRef.set({
      userId: ALICE_UID,
      title: "System check",
      scheduledTimeLabel: "Today, 18:00",
      completed: false,
      createdAt: now,
      updatedAt: now,
    })
  );
  await assertSucceeds(
    remRef.update({
      completed: true,
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // Reject future timestamp spoofing
  await assertFails(
    aliceDb.collection(`users/${ALICE_UID}/notes`).doc("note_future").set({
      userId: ALICE_UID,
      title: "Future Note",
      body: "Bad timestamp",
      createdAt: new Date(Date.now() + 60000),
      updatedAt: new Date(Date.now() + 60000),
    })
  );
});
