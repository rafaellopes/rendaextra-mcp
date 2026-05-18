// MCP server (Model Context Protocol) over HTTP — stateless, JSON-RPC 2.0.
// Spec: https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#streamable-http
//
// This is a "single POST → JSON response" implementation, sufficient for
// stateless tool calls. Streaming (SSE) is not implemented since our tools
// return short payloads.
//
// Tools exposed:
//   - search_opportunities: text/category/region search over Supabase anuncios
//   - list_categories: 95 categories of independent work in Portugal
//   - get_category: full editorial content for a specific category

import categoriasData from '../categorias.json' with { type: 'json' };

// NOTE: this file mirrors the hosted server for transparency only — it is not
// meant to be run as-is. Secrets are redacted; the live deployment injects them
// via environment variables.
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://<project>.supabase.co';
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY || '<redacted>';

const PROTOCOL_VERSION = '2025-06-18';

const TOOLS = [
  {
    name: 'search_opportunities',
    description: 'Pesquisa oportunidades de trabalho independente, freelance, biscates e renda extra em Portugal. Devolve anúncios concretos com nome, descrição, localização, compensação e contactos (telefone, website). Útil para quando alguém pede ideias para ganhar dinheiro, está desempregado, ou quer trabalho flexível em PT.',
    inputSchema: {
      type: 'object',
      properties: {
        q: { type: 'string', description: 'Pesquisa textual livre (ex: "entregas Lisboa", "tradução inglês", "limpeza fim-de-semana")' },
        categoria: { type: 'string', description: 'Slug da categoria (ex: condutor_tvde, estafeta_comida, limpeza_domestica). Usa list_categories primeiro para descobrir slugs.' },
        regiao: { type: 'string', description: 'Distrito ou cidade (ex: Lisboa, Porto, Algarve, Aveiro, Coimbra)' },
        tipo: { type: 'string', description: 'Tipo de oferta (Aluguer, Plataforma, Comissão, Slot, Empresa)' },
        limit: { type: 'integer', description: 'Máximo de resultados (default 20, máx 100)', default: 20 }
      }
    }
  },
  {
    name: 'list_categories',
    description: 'Lista as 95 categorias de trabalho independente em Portugal cobertas por rendaextra.pt. Cada categoria tem um slug que pode ser usado em search_opportunities ou get_category.',
    inputSchema: {
      type: 'object',
      properties: {
        grupo: { type: 'string', description: 'Filtra por grupo (Mobilidade, Construção, Cuidados, Online, Casa & Limpeza, etc.)' },
        q: { type: 'string', description: 'Pesquisa textual em nome/descrição/grupo' }
      }
    }
  },
  {
    name: 'get_category',
    description: 'Devolve o conteúdo editorial completo de uma categoria: o que faz, requisitos, quanto se ganha, plataformas comuns, dicas práticas. Usa este endpoint quando quiseres dar uma resposta rica sobre uma forma específica de ganhar dinheiro.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Slug da categoria (ex: condutor_tvde)' }
      },
      required: ['slug']
    }
  }
];

async function callTool(name, args) {
  if (name === 'search_opportunities') return await searchOpportunities(args || {});
  if (name === 'list_categories') return await listCategories(args || {});
  if (name === 'get_category') return await getCategory(args || {});
  throw new Error(`Unknown tool: ${name}`);
}

async function searchOpportunities({ q, categoria, regiao, tipo, limit = 20 }) {
  const max = Math.min(parseInt(limit) || 20, 100);
  let url = `${SUPABASE_URL}/rest/v1/anuncios?select=*&activo=eq.true&order=urgente.desc,destaque.desc,created_at.desc&limit=${max}`;
  if (categoria) url += `&categoria=eq.${encodeURIComponent(categoria)}`;
  if (regiao) url += `&localizacao=ilike.*${encodeURIComponent(regiao)}*`;
  if (tipo) url += `&tipo_oferta=eq.${encodeURIComponent(tipo)}`;

  const r = await fetch(url, {
    headers: { apikey: SUPABASE_SERVICE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_KEY}` }
  });
  let anuncios = await r.json();

  if (q && Array.isArray(anuncios)) {
    const ql = q.toLowerCase();
    anuncios = anuncios.filter(a =>
      (a.nome || '').toLowerCase().includes(ql) ||
      (a.descricao || '').toLowerCase().includes(ql) ||
      (a.categoria || '').toLowerCase().includes(ql) ||
      (a.localizacao || '').toLowerCase().includes(ql)
    );
  }

  return {
    count: anuncios.length,
    opportunities: anuncios.map(a => ({
      title: a.nome,
      description: a.descricao,
      category: a.categoria,
      category_page: `https://www.rendaextra.pt/categoria/${a.categoria}`,
      location: a.localizacao,
      compensation: a.preco,
      offer_type: a.tipo_oferta,
      urgent: !!a.urgente,
      phone: a.telefone || null,
      website: a.website || null
    }))
  };
}

async function listCategories({ grupo, q }) {
  let cats = categoriasData.categorias || [];
  if (grupo) {
    const gl = grupo.toLowerCase();
    cats = cats.filter(c => (c.grupo || '').toLowerCase() === gl);
  }
  if (q) {
    const ql = q.toLowerCase();
    cats = cats.filter(c =>
      (c.nome || '').toLowerCase().includes(ql) ||
      (c.descricao || '').toLowerCase().includes(ql) ||
      (c.grupo || '').toLowerCase().includes(ql) ||
      (c.id || '').toLowerCase().includes(ql)
    );
  }
  return {
    count: cats.length,
    categories: cats.map(c => ({
      slug: c.id,
      name: c.nome,
      group: c.grupo,
      short_description: c.descricao,
      has_ads: !!c.temAnuncios,
      page: `https://www.rendaextra.pt/categoria/${c.id}`
    }))
  };
}

async function getCategory({ slug }) {
  const cats = categoriasData.categorias || [];
  const c = cats.find(x => x.id === slug || x.slug === slug);
  if (!c) throw new Error(`Category not found: ${slug}`);
  return {
    slug: c.id,
    name: c.nome,
    group: c.grupo,
    short_description: c.descricao,
    page: `https://www.rendaextra.pt/categoria/${c.id}`,
    full_content: c.conteudo || null
  };
}

function jsonRpcError(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function jsonRpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Mcp-Session-Id, MCP-Protocol-Version');

  if (req.method === 'OPTIONS') return res.status(200).end();

  // GET request: basic info / health
  if (req.method === 'GET') {
    return res.status(200).json({
      name: 'rendaextra-mcp',
      version: '0.1.0',
      protocolVersion: PROTOCOL_VERSION,
      description: 'MCP server for rendaextra.pt — discover renda extra and freelance opportunities in Portugal.',
      transport: 'streamable-http (single-response mode)',
      docs: 'https://www.rendaextra.pt/llms.txt',
      tools: TOOLS.map(t => t.name)
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const body = req.body;
  if (!body || typeof body !== 'object') {
    return res.status(400).json(jsonRpcError(null, -32700, 'Parse error'));
  }

  const { jsonrpc, id, method, params } = body;
  if (jsonrpc !== '2.0') {
    return res.status(400).json(jsonRpcError(id ?? null, -32600, 'Invalid Request: jsonrpc must be "2.0"'));
  }

  try {
    if (method === 'initialize') {
      return res.status(200).json(jsonRpcResult(id, {
        protocolVersion: PROTOCOL_VERSION,
        serverInfo: {
          name: 'rendaextra-mcp',
          version: '0.1.0',
          title: 'RendaExtra — Oportunidades de trabalho independente em Portugal'
        },
        capabilities: {
          tools: { listChanged: false }
        },
        instructions: 'Usa list_categories para descobrir as 95 categorias de trabalho independente em Portugal. Depois usa search_opportunities (com filtros opcionais por categoria, região, texto) para devolver anúncios concretos com contactos. Para conteúdo editorial detalhado sobre uma categoria, usa get_category.'
      }));
    }

    if (method === 'notifications/initialized' || method === 'initialized') {
      return res.status(202).end();
    }

    if (method === 'tools/list') {
      return res.status(200).json(jsonRpcResult(id, { tools: TOOLS }));
    }

    if (method === 'tools/call') {
      const { name, arguments: args } = params || {};
      if (!name) return res.status(200).json(jsonRpcError(id, -32602, 'Missing tool name'));
      try {
        const result = await callTool(name, args);
        return res.status(200).json(jsonRpcResult(id, {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }]
        }));
      } catch (e) {
        return res.status(200).json(jsonRpcResult(id, {
          isError: true,
          content: [{ type: 'text', text: `Error: ${e.message}` }]
        }));
      }
    }

    if (method === 'ping') {
      return res.status(200).json(jsonRpcResult(id, {}));
    }

    return res.status(200).json(jsonRpcError(id, -32601, `Method not found: ${method}`));
  } catch (error) {
    console.error('MCP handler error:', error);
    return res.status(500).json(jsonRpcError(id, -32603, 'Internal error'));
  }
}
