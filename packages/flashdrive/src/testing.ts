/** @public A synthetic FlashDrive for tests of code that uses this client. Not the real service. */
export { DRIVE, makeFakeFlashDrive, refusal } from "./testing/fakeFlashDrive.ts";
export type { FakeFlashDrive, FakeRequest, FakeResponse, Fault } from "./testing/fakeFlashDrive.ts";
/** @public */
export { setup } from "./testing/harness.ts";
