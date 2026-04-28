import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";

/**
 * Client for Context7 MCP server
 * Provides up-to-date documentation for libraries and frameworks.
 */
export class ContextSevenClient {
  private client: Client | null = null;
  private transport: SSEClientTransport | null = null;
  private apiKey: string;

  constructor() {
    this.apiKey = process.env.CONTEXT7_API_KEY || "";
  }

  private async ensureConnected() {
    if (this.client) return;

    if (!this.apiKey) {
      throw new Error("CONTEXT7_API_KEY is not set in environment variables.");
    }

    const url = new URL("https://mcp.context7.com/mcp");
    
    this.transport = new SSEClientTransport(url, {
      requestInit: {
        headers: {
          "Authorization": `Bearer ${this.apiKey}`,
        }
      }
    });

    this.client = new Client(
      {
        name: "open-lovable-client",
        version: "1.0.0",
      },
      {
        capabilities: {},
      }
    );

    await this.client.connect(this.transport);
  }

  /**
   * Resolves a library ID from a package name.
   */
  async resolveLibraryId(packageName: string): Promise<string | null> {
    await this.ensureConnected();
    if (!this.client) return null;

    try {
      const result = await this.client.callTool({
        name: "resolve-library-id",
        arguments: { packageName },
      });

      const content = (result as any).content as Array<{ text?: string }> | undefined;

      if (result.isError) {
        console.error("[Context7] Error resolving library ID:", content);
        return null;
      }

      // Assuming the result content has the ID
      return content?.[0]?.text || null;
    } catch (error) {
      console.error("[Context7] Error calling resolve-library-id:", error);
      return null;
    }
  }

  /**
   * Queries documentation for a library.
   */
  async queryDocs(libraryId: string, query: string, version?: string): Promise<string | null> {
    await this.ensureConnected();
    if (!this.client) return null;

    try {
      const result = await this.client.callTool({
        name: "query-docs",
        arguments: { 
          libraryId, 
          query,
          version
        },
      });

      const content = (result as any).content as Array<{ text?: string }> | undefined;

      if (result.isError) {
        console.error("[Context7] Error querying docs:", content);
        return null;
      }

      return content?.[0]?.text || null;
    } catch (error) {
      console.error("[Context7] Error calling query-docs:", error);
      return null;
    }
  }

  async close() {
    if (this.transport) {
      await this.transport.close();
      this.client = null;
      this.transport = null;
    }
  }
}

export const contextSevenClient = new ContextSevenClient();
