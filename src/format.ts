import type { Crise } from './lib/tipos.ts'

// Formatação pt-BR. Espelha Components.swift do app iOS e as linhas 192-193 do protótipo.

const PT = 'pt-BR'
const semPonto = (s: string) => s.replace(/\./g, '')

// "ter, 5 de agosto"
export const fmtEyebrow = (d: Date) =>
  semPonto(d.toLocaleDateString(PT, { weekday: 'short', day: 'numeric', month: 'long' }))

// "ter, 5 ago" — o ICU atual devolve "ter., 5 de ago."; o formatter do iOS (EEE, d MMM)
// não tem o "de", então tiramos para bater com o design.
export const fmtDataHist = (d: Date) =>
  semPonto(d.toLocaleDateString(PT, { weekday: 'short', day: 'numeric', month: 'short' }))
    .replace(' de ', ' ')

// "18:21"
export const fmtHora = (d: Date) => d.toLocaleTimeString(PT, { hour: '2-digit', minute: '2-digit' })

// 45 -> "45 min" | 164 -> "2h44" | 120 -> "2h"
export function fmtDuracao(min: number) {
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60), mm = min % 60
  return `${h}h${mm ? String(mm).padStart(2, '0') : ''}`
}

// 6.5 -> "6h30" | 8 -> "8h"
export const fmtSono = (v: number) => `${Math.floor(v)}h${v % 1 ? '30' : ''}`

// Cronômetro: "12:34" abaixo de 1h, "2:05" (h:mm) depois.
export function fmtDecorrido(ms: number) {
  const s = Math.floor(Math.max(0, ms) / 1000)
  if (s >= 3600) return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

// "10 ago" — rótulo curto do eixo do gráfico diário.
export const fmtDiaEixo = (d: Date) =>
  semPonto(d.toLocaleDateString(PT, { day: 'numeric', month: 'short' })).replace(' de ', ' ')

// "ago/25" — mês + ano, porque o gráfico mensal atravessa a virada do ano.
export const fmtMes = (d: Date) =>
  `${semPonto(d.toLocaleDateString(PT, { month: 'short' }))}/${String(d.getFullYear()).slice(2)}`

// data_nascimento ('2014-03-22') -> 11
export function idade(iso: string | null | undefined, hoje = new Date()): number | null {
  if (!iso) return null
  const [a, m, d] = iso.split('-').map(Number) as [number, number, number]
  let anos = hoje.getFullYear() - a
  if (hoje.getMonth() + 1 < m || (hoje.getMonth() + 1 === m && hoje.getDate() < d)) anos -= 1
  return anos
}

export const duracaoMin = (crise: Pick<Crise, 'inicio' | 'fim'>): number | null =>
  crise.fim
    ? Math.max(1, Math.round((new Date(crise.fim).getTime() - new Date(crise.inicio).getTime()) / 60000))
    : null

const pad2 = (n: number) => String(n).padStart(2, '0')

/** ISO timestamptz → valor de `<input type="datetime-local">` no fuso do aparelho. */
export function paraDatetimeLocal(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** Valor de datetime-local → ISO timestamptz (interpreta no fuso local). `null` se vazio/inválido. */
export function deDatetimeLocal(local: string): string | null {
  if (!local) return null
  const d = new Date(local)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

/**
 * Espelha o CHECK `fim is null or fim > inicio`.
 * `null` = ok; string = mensagem em PT-BR para a UI.
 */
export function validarHorariosCrise(inicio: string, fim: string | null): string | null {
  if (fim == null) return null
  const a = new Date(inicio).getTime()
  const b = new Date(fim).getTime()
  if (Number.isNaN(a) || Number.isNaN(b)) return 'Horário inválido.'
  if (b <= a) return 'O fim precisa ser depois do início.'
  return null
}

/** Postgres `check_violation` (23514) → PT-BR; demais mensagens passam. */
export function mensagemErroCrise(error: { code?: string; message: string }): string {
  if (error.code === '23514') return 'O fim precisa ser depois do início.'
  return error.message
}
