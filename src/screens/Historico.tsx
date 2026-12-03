import { useRef, useState } from 'react'
import {
  fmtDataHist, fmtHora, fmtDuracao, fmtSono, duracaoMin,
  paraDatetimeLocal, deDatetimeLocal, validarHorariosCrise,
} from '../format.ts'
import { INT, GATCHIP, ALIVIOS, ALIVIO_PAL, paraForm, paraBanco } from '../tokens.ts'
import { card, sectionLabel, campo, titulo, eyebrow, CardVazio, Segmented, BotaoPrimario } from '../ui.tsx'
import CamposCrise from '../CamposCrise.tsx'
import type { DadosCrises } from '../useCrises.ts'
import type { Alivio, Crise, CriseSnapshot, FormBanco } from '../lib/tipos.ts'

const campoHorario = { ...campo, colorScheme: 'dark' as const }

const NEUTRO = { fg: 'rgba(235,235,245,.75)', bg: 'rgba(120,120,128,.2)', bd: '.5px solid transparent' }

// Ordem dos chips copiada do protótipo (linhas 238-245) — é o que dá a leitura rápida do card.
type Chipe = { label: string; fg: string; bg: string; bd: string }

function chipsDe(c: CriseSnapshot): Chipe[] {
  const m = INT[c.intensidade] ?? INT['Moderada']
  const chips: Chipe[] = [
    { label: c.intensidade, fg: m.chipFg, bg: m.chipBg, bd: m.chipBd },
    { label: `${c.localizacao} · ${c.carater}`, ...NEUTRO },
    // O protótipo cortava em 2 sintomas; agora que dá pra adicionar sintoma depois,
    // esconder o 3º faz a edição parecer que não salvou. Mostra todos.
    ...c.sintomas.map((s) => ({ label: s, ...NEUTRO })),
  ]
  if (c.sono_horas < 7) {
    chips.push({
      label: `Sono ${fmtSono(c.sono_horas)}`,
      fg: '#c9c2fd', bg: 'rgba(124,108,246,.18)', bd: '.5px solid rgba(124,108,246,.35)',
    })
  }
  // Cada gatilho vem seguido do seu detalhe, para a leitura ficar "Alimentação → leite · pão".
  for (const g of c.gatilhos) {
    chips.push({ label: g, ...(GATCHIP[g as keyof typeof GATCHIP] ?? GATCHIP['Estresse']) })
    const itens = c.detalhes?.[g] ?? []
    if (itens.length) {
      chips.push({
        label: `“${itens.join(' · ')}”`,
        fg: 'rgba(235,235,245,.6)', bg: 'rgba(120,120,128,.14)', bd: '.5px dashed rgba(255,255,255,.2)',
      })
    }
  }
  return chips
}

// Editar depois do fato: sintoma notado no dia seguinte, alívio horas depois, ou
// horário digitado errado. Mesmo formulário do registro + horários à parte (não
// entram em CamposCrise — no registro o início é "agora").
function EditarCrise({ c, atualizar, fechar }: {
  c: Crise
  atualizar: DadosCrises['atualizar']
  fechar: () => void
}) {
  const [form, setForm] = useState(() => paraForm(c))
  // Snapshot da abertura (o key={id} garante montagem por crise): é contra ele que o diff
  // roda. Comparar com a linha atual acusaria como "editado" o campo que mudou no servidor.
  const inicial = useRef(paraBanco(paraForm(c))).current
  const [inicioLocal, setInicioLocal] = useState(() => paraDatetimeLocal(c.inicio))
  const [fimLocal, setFimLocal] = useState(() => (c.fim ? paraDatetimeLocal(c.fim) : ''))
  const inicioInicial = useRef(c.inicio).current
  const fimInicial = useRef(c.fim).current
  const [alivio, setAlivio] = useState<Alivio | null>(c.alivio)
  const alivioInicial = useRef(c.alivio).current
  const [erroHorario, setErroHorario] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)

  // Só o que o usuário mexeu vai pro banco. Mandar a linha inteira reverteria o que mudou
  // enquanto o editor estava aberto — no desktop o overlay da crise em andamento escreve
  // na mesma linha, ao lado deste form.
  const salvar = async () => {
    const inicioIso = deDatetimeLocal(inicioLocal)
    const fimIso = c.fim ? deDatetimeLocal(fimLocal) : null
    if (!inicioIso || (c.fim && !fimIso)) {
      setErroHorario('Horário inválido.')
      return
    }
    const erro = validarHorariosCrise(inicioIso, fimIso)
    if (erro) { setErroHorario(erro); return }
    setErroHorario(null)

    const novos = paraBanco(form)
    const campos: Partial<Crise> = Object.fromEntries(
      Object.entries(novos)
        .filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(inicial[k as keyof FormBanco])),
    )
    if (new Date(inicioIso).getTime() !== new Date(inicioInicial).getTime()) {
      campos.inicio = inicioIso
    }
    if (fimIso && fimInicial && new Date(fimIso).getTime() !== new Date(fimInicial).getTime()) {
      campos.fim = fimIso
    }
    if (c.fim && alivio !== alivioInicial) campos.alivio = alivio
    if (!Object.keys(campos).length) { fechar(); return }
    setOcupado(true)
    if (await atualizar(c.id, campos)) fechar()
    else setOcupado(false)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ ...eyebrow, padding: '0 4px' }}>editando a crise de {fmtDataHist(new Date(c.inicio))}</div>

      <section style={card}>
        <div style={sectionLabel}>Horário</div>
        <label htmlFor="crise-inicio" style={{ display: 'block', fontSize: 15, fontWeight: 600, marginBottom: 8 }}>
          Início
        </label>
        <input id="crise-inicio" type="datetime-local" style={campoHorario}
          value={inicioLocal}
          onChange={(e) => { setInicioLocal(e.target.value); setErroHorario(null) }} />
        {c.fim ? (
          <>
            <label htmlFor="crise-fim" style={{
              display: 'block', fontSize: 15, fontWeight: 600, margin: '14px 0 8px',
            }}>
              Fim
            </label>
            <input id="crise-fim" type="datetime-local" style={campoHorario}
              value={fimLocal}
              onChange={(e) => { setFimLocal(e.target.value); setErroHorario(null) }} />
          </>
        ) : (
          <div style={{ fontSize: 13, color: 'rgba(235,235,245,.45)', marginTop: 10 }}>
            Crise em andamento — o fim é definido ao encerrar.
          </div>
        )}
        {erroHorario && (
          <div role="alert" style={{ fontSize: 13, color: '#ffb5b0', marginTop: 10 }}>{erroHorario}</div>
        )}
      </section>

      <CamposCrise form={form} setForm={setForm} />
      {c.fim && (
        <section style={card}>
          <div style={sectionLabel}>Aliviou?</div>
          <Segmented opcoes={ALIVIOS} valor={alivio} palette={ALIVIO_PAL} onChange={setAlivio}
            fontSize={14} padding="8px 0" />
        </section>
      )}
      <BotaoPrimario onClick={salvar} disabled={ocupado}>Salvar alterações</BotaoPrimario>
      <button type="button" onClick={fechar} style={{
        background: 'none', border: 'none', fontFamily: 'inherit', padding: 8,
        fontSize: 13, color: 'rgba(235,235,245,.45)', cursor: 'pointer',
      }}>Cancelar</button>
    </div>
  )
}

// Exportado para a página pública montar os mesmos cards. Sem `editar`/`apagar` ele
// vira só leitura — nada de um segundo card que diverge deste.
export function CriseCard({ c, apagar, editar }: {
  c: CriseSnapshot
  /** Sem apagar/editar o card vira só leitura — é assim que a página pública o usa. */
  apagar?: () => void
  editar?: () => void
}) {
  const m = INT[c.intensidade] ?? INT['Moderada']
  const inicio = new Date(c.inicio)
  const d = duracaoMin(c)

  const remover = () => {
    if (confirm(`Apagar a crise de ${fmtDataHist(inicio)}? Isso não pode ser desfeito.`)) apagar?.()
  }

  return (
    <article style={{ ...card, borderRadius: 24, padding: '15px 16px', boxShadow: 'inset 1px 1px 1px rgba(255,255,255,.10),0 8px 24px rgba(0,0,0,.25)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
          <span aria-hidden="true" style={{
            flex: 'none', width: 11, height: 11, borderRadius: '50%',
            background: m.dot, boxShadow: `0 0 10px ${m.glow}`,
          }} />
          <span style={{ fontSize: 16, fontWeight: 700, whiteSpace: 'nowrap' }}>{fmtDataHist(inicio)}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {c.fim ? (
            <span style={{ fontSize: 13.5, color: 'rgba(235,235,245,.55)', whiteSpace: 'nowrap' }}>
              {fmtHora(inicio)} – {fmtHora(new Date(c.fim))} · {fmtDuracao(d!)}
            </span>
          ) : (
            <span style={{ fontSize: 13.5, fontWeight: 600, color: '#ff6961', whiteSpace: 'nowrap' }}>Em andamento</span>
          )}
          {editar && ([['✎', 'Editar', editar], ['✕', 'Apagar', remover]] as const).map(([icone, rotulo, acao]) => (
            <button key={rotulo} type="button" onClick={acao} title={rotulo}
              aria-label={`${rotulo} crise de ${fmtDataHist(inicio)}`} style={{
                flex: 'none', width: 28, height: 28, borderRadius: 999, cursor: 'pointer',
                background: 'rgba(120,120,128,.2)', border: '.5px solid rgba(255,255,255,.1)',
                color: 'rgba(235,235,245,.55)', fontSize: 13, lineHeight: 1, fontFamily: 'inherit',
              }}>{icone}</button>
          ))}
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {chipsDe(c).map((ch, i) => (
          <span key={i} style={{
            padding: '5px 11px', borderRadius: 999, fontSize: 12, fontWeight: 600,
            color: ch.fg, background: ch.bg, border: ch.bd,
          }}>{ch.label}</span>
        ))}
      </div>

      <div style={{ marginTop: 9, fontSize: 13, color: 'rgba(235,235,245,.5)' }}>
        {c.medicacao
          ? `℞ ${c.medicacao}${c.alivio ? ` · alívio ${c.alivio.toLowerCase()}` : ''}`
          : 'Sem medicação'}
      </div>
    </article>
  )
}

export default function Historico(
  { crises, carregando, apagar, atualizar }: Pick<DadosCrises, 'crises' | 'carregando' | 'apagar' | 'atualizar'>,
) {
  const n = crises.length
  const [editando, setEditando] = useState<string | null>(null)
  const crise = crises.find((c) => c.id === editando)

  if (crise) {
    return <EditarCrise key={crise.id} c={crise} atualizar={atualizar} fechar={() => setEditando(null)} />
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ padding: '4px 4px 2px' }}>
        <div style={eyebrow}>
          {carregando ? 'carregando…' : `${n} ${n === 1 ? 'crise registrada' : 'crises registradas'}`}
        </div>
        <h1 style={{ ...titulo, margin: 0 }}>Histórico</h1>
      </div>
      {!carregando && n === 0 && (
        // Sem citar "aba": no desktop o registro é o botão da sidebar.
        <CardVazio titulo="Nenhuma crise registrada" sub="Registre a primeira crise para começar." />
      )}
      {crises.map((c) => (
        <CriseCard key={c.id} c={c} apagar={() => apagar(c.id)} editar={() => setEditando(c.id)} />
      ))}
    </div>
  )
}
