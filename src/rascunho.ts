// Rascunho local da crise ativa quando a rede falha.
// Fora do useCrises de propósito: igual a sessao/serial/sync — puro e testável sem
// Supabase nem React. localStorage (não SW): PHI só neste aparelho, sem cache de shell.
import type { Store } from './sessao.ts'
import type { Crise, FormBanco } from './lib/tipos.ts'

export const PREFIXO_RASCUNHO = 'diario:rascunho:'
export const chaveRascunho = (pacienteId: string) => `${PREFIXO_RASCUNHO}${pacienteId}`

/** Id sintético da crise que ainda não chegou ao servidor. */
export const idLocal = (pacienteId: string) => `local:${pacienteId}`
export const ehIdLocal = (id: string) => id.startsWith('local:')

const browser = (): Store | null =>
  typeof localStorage === 'undefined' ? null : localStorage

/** Campos que o rascunho pode acumular depois do formulário inicial. */
export type PatchCrise = Partial<Pick<
  Crise,
  'intensidade' | 'localizacao' | 'carater' | 'sintomas' | 'sono_horas' | 'gatilhos' |
  'detalhes' | 'medicacao' | 'alivio' | 'fim'
>>

type Base = {
  versao: 1
  pacienteId: string
  atualizadoEm: string
}

/** Crise nova que não conseguiu INSERT. */
export type RascunhoCriar = Base & {
  tipo: 'criar'
  form: FormBanco
  inicio: string
  patch: PatchCrise
}

/** PATCH pendente numa crise que já existe no servidor. */
export type RascunhoAtualizar = Base & {
  tipo: 'atualizar'
  criseId: string
  patch: PatchCrise
}

export type Rascunho = RascunhoCriar | RascunhoAtualizar

export type PlanoSync =
  | { acao: 'inserir'; inicio: string; campos: FormBanco & PatchCrise }
  | { acao: 'atualizar'; criseId: string; campos: PatchCrise }
  | { acao: 'nop' }

const CAMPOS_PATCH: (keyof PatchCrise)[] = [
  'intensidade', 'localizacao', 'carater', 'sintomas', 'sono_horas', 'gatilhos',
  'detalhes', 'medicacao', 'alivio', 'fim',
]

/** Junta patches: o mais novo ganha por chave. */
export function mesclarPatch(a: PatchCrise, b: PatchCrise): PatchCrise {
  return { ...a, ...b }
}

export function lerRascunho(pacienteId: string, store: Store | null = browser()): Rascunho | null {
  if (!store || !pacienteId) return null
  try {
    const cru = store.getItem(chaveRascunho(pacienteId))
    if (!cru) return null
    const v = JSON.parse(cru) as Rascunho
    if (v?.versao !== 1 || v.pacienteId !== pacienteId) return null
    if (v.tipo === 'criar' && v.form && v.inicio) return v
    if (v.tipo === 'atualizar' && v.criseId && v.patch) return v
    return null
  } catch {
    return null
  }
}

export function gravarRascunho(r: Rascunho, store: Store | null = browser()): boolean {
  if (!store) return false
  try {
    store.setItem(chaveRascunho(r.pacienteId), JSON.stringify(r))
    return true
  } catch {
    return false
  }
}

export function apagarRascunho(pacienteId: string, store: Store | null = browser()) {
  try { store?.removeItem(chaveRascunho(pacienteId)) } catch { /* Safari privado */ }
}

/** Limpa rascunhos conhecidos (ex.: ao excluir a conta neste aparelho). */
export function apagarRascunhos(pacienteIds: string[], store: Store | null = browser()) {
  for (const id of pacienteIds) apagarRascunho(id, store)
}

/** Apaga todo `diario:rascunho:*` deste aparelho — usado na exclusão de conta. */
export function apagarTodosRascunhos(store: Store | null = browser()) {
  if (!store) return
  try {
    // localStorage real tem length/key; o Store de teste (Map) não — aí basta não fazer nada
    // além dos ids conhecidos se o caller passar por apagarRascunhos.
    const ls = store as Store & { length?: number; key?: (i: number) => string | null }
    if (typeof ls.length !== 'number' || typeof ls.key !== 'function') return
    const chaves: string[] = []
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i)
      if (k?.startsWith(PREFIXO_RASCUNHO)) chaves.push(k)
    }
    for (const k of chaves) {
      try { store.removeItem(k) } catch { /* ignore */ }
    }
  } catch { /* Safari privado */ }
}

/** Rede caída ou falha de fetch — não confundir com 4xx/5xx do PostgREST. */
export function ehErroRede(
  error: { message?: string; status?: number } | null | undefined,
  online = typeof navigator === 'undefined' ? true : navigator.onLine,
): boolean {
  if (!online) return true
  if (!error) return false
  if (error.status === 0) return true
  const msg = (error.message ?? '').toLowerCase()
  return /failed to fetch|networkerror|network request failed|load failed|fetch failed|offline|timed? ?out|err_network|econnrefused|econnreset|internet (connection|disconnected)|unavailable/i.test(msg)
}

/** Monta a crise local que a UI mostra enquanto o INSERT não rolou. */
export function criseDoRascunho(r: RascunhoCriar, userId = ''): Crise {
  return {
    id: idLocal(r.pacienteId),
    user_id: userId,
    paciente_id: r.pacienteId,
    inicio: r.inicio,
    fim: r.patch.fim ?? null,
    alivio: r.patch.alivio ?? null,
    intensidade: r.patch.intensidade ?? r.form.intensidade,
    localizacao: r.patch.localizacao ?? r.form.localizacao,
    carater: r.patch.carater ?? r.form.carater,
    sintomas: r.patch.sintomas ?? r.form.sintomas,
    sono_horas: r.patch.sono_horas ?? r.form.sono_horas,
    gatilhos: r.patch.gatilhos ?? r.form.gatilhos,
    detalhes: r.patch.detalhes ?? r.form.detalhes,
    medicacao: r.patch.medicacao ?? r.form.medicacao,
  }
}

/**
 * Lista que a tela vê: aplica o rascunho por cima do que veio do servidor.
 * Se já existe crise aberta e o rascunho é "criar", funde no ativo (nunca inventa a segunda).
 */
export function comRascunho(crises: Crise[], r: Rascunho | null, userId = ''): Crise[] {
  if (!r) return crises
  if (r.tipo === 'criar') {
    const ativa = crises.find((c) => !c.fim)
    if (ativa) {
      const campos = { ...r.form, ...r.patch }
      return crises.map((c) => (c.id === ativa.id ? { ...c, ...campos } : c))
    }
    return [criseDoRascunho(r, userId), ...crises]
  }
  return crises.map((c) => (c.id === r.criseId ? { ...c, ...r.patch } : c))
}

/**
 * O que fazer ao voltar a rede, respeitando `crises_uma_ativa`.
 * Se já há crise aberta no servidor, o "criar" vira UPDATE nela — nunca um segundo INSERT.
 */
export function planoSync(r: Rascunho, crises: Crise[]): PlanoSync {
  if (r.tipo === 'criar') {
    const campos = { ...r.form, ...r.patch }
    const ativa = crises.find((c) => !c.fim)
    if (ativa) return { acao: 'atualizar', criseId: ativa.id, campos }
    return { acao: 'inserir', inicio: r.inicio, campos }
  }
  if (!crises.some((c) => c.id === r.criseId)) return { acao: 'nop' }
  if (!Object.keys(r.patch).length) return { acao: 'nop' }
  return { acao: 'atualizar', criseId: r.criseId, campos: r.patch }
}

/** Abre (ou reforça) um rascunho de criação a partir do formulário. */
export function rascunhoCriar(
  pacienteId: string,
  form: FormBanco,
  inicio = new Date().toISOString(),
  agora = new Date().toISOString(),
): RascunhoCriar {
  return { versao: 1, tipo: 'criar', pacienteId, form, inicio, patch: {}, atualizadoEm: agora }
}

/** Acumula um patch no rascunho existente, ou cria um de atualização. */
export function acumularPatch(
  atual: Rascunho | null,
  pacienteId: string,
  criseId: string,
  campos: PatchCrise,
  agora = new Date().toISOString(),
): Rascunho {
  const patch = Object.fromEntries(
    CAMPOS_PATCH.filter((k) => campos[k] !== undefined).map((k) => [k, campos[k]]),
  ) as PatchCrise

  if (atual?.tipo === 'criar' && (ehIdLocal(criseId) || atual.pacienteId === pacienteId)) {
    return { ...atual, patch: mesclarPatch(atual.patch, patch), atualizadoEm: agora }
  }
  if (atual?.tipo === 'atualizar' && atual.criseId === criseId) {
    return { ...atual, patch: mesclarPatch(atual.patch, patch), atualizadoEm: agora }
  }
  return {
    versao: 1, tipo: 'atualizar', pacienteId, criseId, patch, atualizadoEm: agora,
  }
}
