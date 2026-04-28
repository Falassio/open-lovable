import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

/**
 * Client for 21st.dev Magic MCP server
 * Provides AI-powered UI component generation.
 */
export class TwentyFirstClient {
  private client: Client | null = null;
  private transport: StdioClientTransport | null = null;
  private apiKey: string;

  constructor() {
    this.apiKey = process.env.TWENTY_FIRST_API_KEY || "";
  }

  private async ensureConnected() {
    if (this.client) return;

    if (!this.apiKey) {
      throw new Error("TWENTY_FIRST_API_KEY is not set in environment variables.");
    }

    this.transport = new StdioClientTransport({
      command: "npx",
      args: ["-y", "@21st-dev/magic@latest"],
      env: {
        ...process.env,
        API_KEY: this.apiKey,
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
   * Generates a UI component based on a description.
   */
  async generateComponent(description: string): Promise<string | null> {
    await this.ensureConnected();
    if (!this.client) return null;

    try {
      // The tool name might be 'generate_component' or similar. 
      // We'll use 'search_inspiration' or 'get_component_code' if we find them.
      // Based on docs, it might be triggered by just a prompt or a specific tool.
      
      // First, list tools to be sure
      const tools = await this.client.listTools();
      console.log("[21st.dev] Available tools:", tools.tools.map(t => t.name));

      // Look for a tool that seems relevant
      const toolName = tools.tools.find(t => 
        t.name.includes("generate") || t.name.includes("search") || t.name.includes("component")
      )?.name || "generate_component";

      const result = await this.client.callTool({
        name: toolName,
        arguments: { 
          prompt: description,
          description: description // Some tools use 'prompt', some 'description'
        },
      });

      const content = (result as any).content as Array<{ text?: string }> | undefined;

      if (result.isError) {
        console.error("[21st.dev] Error generating component:", content);
        return null;
      }

      return content?.[0]?.text || null;
    } catch (error) {
      console.error("[21st.dev] Error calling 21st.dev:", error);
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

export const twentyFirstClient = new TwentyFirstClient();
