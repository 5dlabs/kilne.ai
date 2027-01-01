// oxlint-disable-next-line effecttsgo/node-builtin-import -- Validate inherited stdio descriptors by number.
import * as NodeFS from "node:fs";
import { resolveOpenClawExecSecret } from "../provider/OpenClawKeychain.ts";

function isPipe(fd: number): boolean {
  const stat = NodeFS.fstatSync(fd);
  return stat.isFIFO() || stat.isSocket();
}

export async function runOpenClawCredentialCli(
  args: readonly string[],
  resolve = resolveOpenClawExecSecret,
): Promise<void> {
  try {
    const [provider, referenceId] = args;
    if (args.length !== 2 || !provider || !referenceId || !isPipe(0) || !isPipe(1)) {
      throw new Error("OpenClaw credential requests require a private pipe.");
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      const buffer = Buffer.from(chunk);
      size += buffer.length;
      if (size > 4096) throw new Error("OpenClaw credential request is too large.");
      chunks.push(buffer);
    }
    const request: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const result = await resolve(provider, referenceId, request);
    process.stdout.write(JSON.stringify(result));
  } catch {
    // The Gateway reports the failed resolution. Never forward native or parser errors.
    process.exitCode = 1;
  }
}
