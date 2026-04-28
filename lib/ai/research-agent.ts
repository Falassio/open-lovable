import { twentyFirstClient } from '@/lib/mcp/twenty-first';
import { contextSevenClient } from '@/lib/mcp/context-seven';

interface ResearchResult {
  source: '21st-dev' | 'context7';
  content: string;
}

/**
 * Agent that performs background research using MCP tools
 * to provide context for the main generation agent.
 */
export async function performAgenticResearch(prompt: string): Promise<ResearchResult[]> {
  const results: ResearchResult[] = [];

  try {
    // 1. Identify if we need UI components (21st.dev)
    const uiKeywords = ['component', 'ui', 'hero', 'header', 'footer', 'card', 'navbar', 'modal', 'form', 'landing page', 'dashboard'];
    const needsUI = uiKeywords.some(kw => prompt.toLowerCase().includes(kw));

    if (needsUI) {
      console.log('[ResearchAgent] Triggering 21st.dev research for:', prompt);
      const componentCode = await twentyFirstClient.generateComponent(prompt);
      if (componentCode) {
        results.push({
          source: '21st-dev',
          content: `### 21st.dev UI Inspiration/Component:\n${componentCode}`
        });
      }
    }

    // 2. Identify if we need documentation (Context7)
    // We look for package names or "how to use X"
    const libRegex = /how to (?:use|integrate|install|setup) ([a-zA-Z0-9\-_@/]+)/i;
    const match = prompt.match(libRegex);
    
    if (match) {
      const packageName = match[1];
      console.log('[ResearchAgent] Triggering Context7 research for:', packageName);
      
      const libraryId = await contextSevenClient.resolveLibraryId(packageName);
      if (libraryId) {
        const docs = await contextSevenClient.queryDocs(libraryId, prompt);
        if (docs) {
          results.push({
            source: 'context7',
            content: `### Context7 Documentation for ${packageName}:\n${docs}`
          });
        }
      }
    }

    return results;
  } catch (error) {
    console.error('[ResearchAgent] Error during research:', error);
    return results; // Return whatever we managed to get
  }
}
