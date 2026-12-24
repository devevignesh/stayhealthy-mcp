/** A problem with this Mac's setup. The message is safe to show the user. */
export class SetupError extends Error {
  override name = "SetupError";
}
