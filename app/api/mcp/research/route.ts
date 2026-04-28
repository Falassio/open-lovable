import { NextRequest, NextResponse } from 'next/server';
import { twentyFirstClient } from '@/lib/mcp/twenty-first';
import { contextSevenClient } from '@/lib/mcp/context-seven';

export async function POST(request: NextRequest) {
  try {
    const { type, query, packageName, libraryId, version } = await request.json();

    if (type === '21st-dev') {
      if (!query) return NextResponse.json({ error: 'Query is required for 21st.dev' }, { status: 400 });
      console.log('[MCP API] Researching 21st.dev for:', query);
      const result = await twentyFirstClient.generateComponent(query);
      return NextResponse.json({ result });
    }

    if (type === 'context7-resolve') {
      if (!packageName) return NextResponse.json({ error: 'Package name is required for Context7' }, { status: 400 });
      console.log('[MCP API] Resolving Context7 library ID for:', packageName);
      const libraryId = await contextSevenClient.resolveLibraryId(packageName);
      return NextResponse.json({ libraryId });
    }

    if (type === 'context7-query') {
      if (!libraryId || !query) return NextResponse.json({ error: 'Library ID and query are required for Context7' }, { status: 400 });
      console.log(`[MCP API] Querying Context7 docs for ${libraryId}:`, query);
      const result = await contextSevenClient.queryDocs(libraryId, query, version);
      return NextResponse.json({ result });
    }

    return NextResponse.json({ error: 'Invalid research type' }, { status: 400 });

  } catch (error) {
    console.error('[MCP API] Error in research route:', error);
    return NextResponse.json({ 
      error: error instanceof Error ? error.message : 'Unknown error' 
    }, { status: 500 });
  }
}
