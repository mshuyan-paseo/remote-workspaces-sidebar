/**
 * Minimal typings for the `ws` package, which ships no declaration file.
 *
 * The server uses `ws` only to dial a local Unix socket or Windows named pipe:
 * Paseo's own client transport does the same, and the runtime's built-in
 * WebSocket cannot reach IPC. This declaration covers exactly what
 * `server/project-remover.ts` uses, keeping the runtime dependency honest
 * without pulling in `@types/ws`.
 */
declare module "ws" {
  export interface WebSocketOptions {
    socketPath?: string;
    /** Upstream 21b2705 IPC dial shape: net.connect to a Unix socket / named pipe. */
    createConnection?: () => import("node:net").Socket;
    maxPayload?: number;
  }

  export class WebSocket {
    constructor(
      address: string,
      protocols?: string | readonly string[],
      options?: WebSocketOptions,
    );
    readonly readyState: number;
    addEventListener(type: string, listener: (event: any) => void): void;
    removeEventListener(type: string, listener: (event: any) => void): void;
    send(data: string): void;
    close(code?: number, reason?: string): void;
  }
}
