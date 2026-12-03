// Pacientes: um responsável, N filhos. Toda crise pertence a um — o paciente
// selecionado é o filtro de tudo que o app mostra.
import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from './lib/supabase.ts'
import { card, campo, titulo, eyebrow, sectionLabel, BotaoPrimario, Secundaria } from './ui.tsx'
import { idade } from './format.ts'
import { useAoVoltar } from './sync.ts'
import { confirmaApagarPaciente, precisaRemarcarSouEu } from './conta.ts'
import type { Paciente } from './lib/tipos.ts'
import type { FormEvent } from 'react'

/** Campos editáveis de um paciente — o que o form devolve.
 *  `sou_eu` não está no form: quem marca é a tela de Ajustes, uma escolha da conta. */
export type CamposPaciente = Pick<Paciente, 'nome' | 'data_nascimento'> & { sou_eu?: boolean }

/** Onde fica o paciente escolhido neste aparelho. Exportada porque apagar a conta
 *  também apaga isto — senão a próxima conta neste browser herdava a escolha da anterior. */
export const chaveLocal = (userId: string) => `paciente:${userId}`

export type DadosPacientes = ReturnType<typeof usePacientes>

export function usePacientes(userId: string) {
  const [pacientes, setPacientes] = useState<Paciente[]>([])
  const [id, setId] = useState<string | null>(() => localStorage.getItem(chaveLocal(userId)))
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.from('pacientes').select('*').order('criado_em')
    if (error) setErro(error.message)
    else setPacientes(data)
    setCarregando(false)
  }, [])

  // Paciente novo ou renomeado no outro celular tem de aparecer aqui também. Sem filtro: a
  // RLS já limita à conta, e a lista é curta demais para valer um merge próprio — recarrega.
  useEffect(() => {
    const canal = supabase.channel(`pacientes:${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pacientes' }, () => carregar())
      .subscribe((status) => { if (status === 'SUBSCRIBED') carregar() })
    return () => { supabase.removeChannel(canal) }
  }, [userId, carregar])

  useAoVoltar(carregar)

  const escolher = useCallback((novo: string) => {
    setId(novo)
    localStorage.setItem(chaveLocal(userId), novo)
  }, [userId])

  const criar = useCallback(async (campos: CamposPaciente) => {
    const { data, error } = await supabase.from('pacientes').insert(campos).select().single()
    if (error) { setErro(error.message); return false }
    setPacientes((ps) => [...ps, data])
    escolher(data.id)
    return true
  }, [escolher])

  /** Quem, entre os pacientes da conta, é o próprio dono dela. `null` = ninguém.
   *  Marcar vai pela função do banco (troca as duas linhas numa transação só); desmarcar
   *  é um update comum, porque limpar não pode cruzar com o índice único. */
  const definirSouEu = useCallback(async (pid: string | null) => {
    const { error } = pid
      ? await supabase.rpc('definir_sou_eu', { pid })
      : await supabase.from('pacientes').update({ sou_eu: false }).eq('sou_eu', true)
    if (error) { setErro(error.message); return false }
    await carregar()
    return true
  }, [carregar])

  const salvar = useCallback(async (pid: string, campos: CamposPaciente) => {
    const { data, error } = await supabase.from('pacientes')
      .update(campos).eq('id', pid).select().single()
    if (error) { setErro(error.message); return false }
    setPacientes((ps) => ps.map((p) => (p.id === pid ? data : p)))
    return true
  }, [])

  /** Apaga o paciente; crises e links do médico caem no cascade do banco.
   *  Quem chamou já resolveu `sou_eu` (remarcou ou aceitou "só acompanho"). */
  const apagar = useCallback(async (pid: string) => {
    const { error } = await supabase.from('pacientes').delete().eq('id', pid)
    if (error) { setErro(error.message); return false }
    setPacientes((ps) => {
      const resto = ps.filter((p) => p.id !== pid)
      // Se o selecionado sumiu, cai no primeiro que restou (ou limpa o localStorage).
      if (id === pid) {
        const proximo = resto[0]?.id ?? null
        if (proximo) localStorage.setItem(chaveLocal(userId), proximo)
        else localStorage.removeItem(chaveLocal(userId))
        setId(proximo)
      }
      return resto
    })
    return true
  }, [id, userId])

  // Se o id guardado no localStorage não existe mais (apagado em outro device), cai no primeiro.
  const selecionado = pacientes.find((p) => p.id === id) ?? pacientes[0] ?? null

  return { pacientes, selecionado, carregando, erro, setErro, escolher, criar, salvar, apagar, definirSouEu }
}

/** Form de paciente. Sem `inicial` = criando; com = editando.
 *  Apagar (só na edição) segue o mesmo desenho da exclusão de conta: botão vermelho
 *  revela o card, o card pede o nome e — se for `sou_eu` com outros — a remarcação;
 *  o `confirm()` nativo pergunta uma última vez. */
export function FormPaciente({ inicial, primeiro, onSalvar, onCancelar, onApagar, outros = [] }: {
  inicial?: Paciente | null
  primeiro?: boolean
  onSalvar: (campos: CamposPaciente) => Promise<boolean>
  onCancelar?: () => void
  /** `novoSouEu` só vem preenchido quando a UI pediu remarcação (`string` = outro
   *  paciente; `null` = só acompanho). Sem remarcação o argumento fica `undefined`. */
  onApagar?: (novoSouEu?: string | null) => Promise<boolean>
  /** Outros pacientes da conta — usados só para remarcação de `sou_eu`. */
  outros?: Paciente[]
}) {
  const [nome, setNome] = useState(inicial?.nome ?? '')
  const [nasc, setNasc] = useState(inicial?.data_nascimento ?? '')
  const [salvando, setSalvando] = useState(false)
  const hoje = new Date().toISOString().slice(0, 10)

  const enviar = async (e: FormEvent) => {
    e.preventDefault()
    if (!nome.trim() || salvando) return
    setSalvando(true)
    const ok = await onSalvar({ nome: nome.trim(), data_nascimento: nasc || null })
    if (ok) onCancelar?.()
    else setSalvando(false)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <form onSubmit={enviar} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ padding: '4px 4px 2px' }}>
          <div style={eyebrow}>{primeiro ? 'quem você vai acompanhar' : 'paciente'}</div>
          <h1 style={{ ...titulo, margin: 0 }}>{inicial ? 'Editar paciente' : 'Novo paciente'}</h1>
        </div>
        <section style={{ ...card, padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <label>
            <div style={sectionLabel}>Nome</div>
            <input value={nome} onChange={(e) => setNome(e.target.value)} autoFocus
              placeholder="Ex.: Manu" style={campo} />
          </label>
          <label>
            <div style={sectionLabel}>Nascimento (opcional)</div>
            <input type="date" value={nasc} max={hoje}
              onChange={(e) => setNasc(e.target.value)} style={campo} />
          </label>
        </section>
        <BotaoPrimario type="submit" disabled={!nome.trim() || salvando}>
          {inicial ? 'Salvar' : 'Começar a acompanhar'}
        </BotaoPrimario>
        {onCancelar && (
          <button type="button" onClick={onCancelar} style={{
            background: 'none', border: 'none', fontFamily: 'inherit', padding: 8,
            fontSize: 13, color: 'rgba(235,235,245,.45)', cursor: 'pointer',
          }}>Cancelar</button>
        )}
      </form>
      {inicial && onApagar && (
        <ApagarPaciente
          paciente={inicial}
          outros={outros}
          onApagar={onApagar}
          onFechou={onCancelar}
        />
      )}
    </div>
  )
}

/** Portão destrutivo espelhado de `ExcluirConta`: explica o que some, pede o nome,
 *  e — se o paciente for `sou_eu` com outros na conta — obriga a remarcação. */
function ApagarPaciente({ paciente, outros, onApagar, onFechou }: {
  paciente: Paciente
  outros: Paciente[]
  onApagar: (novoSouEu?: string | null) => Promise<boolean>
  onFechou?: () => void
}) {
  const [confirmando, setConfirmando] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [nomeConfirma, setNomeConfirma] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const remarcar = precisaRemarcarSouEu(paciente, outros)
  // '' = ainda não escolheu; 'ninguem' = só acompanho; uuid = novo sou_eu.
  const [proximo, setProximo] = useState('')
  const campoRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (confirmando) campoRef.current?.focus()
  }, [confirmando])

  const excluir = async () => {
    const falta = confirmaApagarPaciente({ nome: paciente.nome, nomeConfirma })
    if (falta) { setMsg(falta); return }
    if (remarcar && !proximo) {
      setMsg('Escolha quem fica marcado como você, ou “só acompanho”.')
      return
    }
    if (!confirm(`Apagar ${paciente.nome} e todas as crises dele? Isso não pode ser desfeito.`)) return
    setOcupado(true); setMsg(null)
    const novoSouEu = remarcar
      ? (proximo === 'ninguem' ? null : proximo)
      : undefined
    const ok = await onApagar(novoSouEu)
    if (!ok) {
      setOcupado(false)
      setMsg('Não foi possível apagar o paciente. Tente de novo.')
      return
    }
    onFechou?.()
  }

  if (!confirmando) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center' }}>
        <Secundaria perigo onClick={() => setConfirmando(true)}>Apagar paciente</Secundaria>
      </div>
    )
  }

  // Fora do <form> de edição: Enter no nome confirma o apagar, não o Salvar.
  return (
    <div style={{
      ...card, padding: 18, display: 'flex', flexDirection: 'column', gap: 12,
      background: 'rgba(255,69,58,.12)', border: '.5px solid rgba(255,69,58,.3)',
    }}>
      <div style={{ fontSize: 16, fontWeight: 700, color: '#ffb5b0' }}>Apagar {paciente.nome}?</div>
      <div style={{ fontSize: 13, lineHeight: 1.45, color: 'rgba(235,235,245,.65)' }}>
        Some o paciente, todas as crises dele e os links já enviados ao médico.
        Não dá para desfazer.
      </div>
      {remarcar && (
        <label>
          <div style={sectionLabel}>Quem é você depois disso</div>
          <select value={proximo} disabled={ocupado} aria-label="Quem é você depois disso"
            onChange={(e) => { setProximo(e.target.value); setMsg(null) }}
            style={{ ...campo, fontWeight: 600, appearance: 'none', cursor: ocupado ? 'default' : 'pointer' }}>
            <option value="" style={{ color: '#000' }}>Escolha…</option>
            {outros.map((p) => (
              <option key={p.id} value={p.id} style={{ color: '#000' }}>{p.nome} — usuário e paciente</option>
            ))}
            <option value="ninguem" style={{ color: '#000' }}>Ninguém — só acompanho</option>
          </select>
        </label>
      )}
      <label>
        <div style={sectionLabel}>Nome do paciente</div>
        <input ref={campoRef} type="text" autoComplete="off" style={campo}
          value={nomeConfirma} disabled={ocupado}
          onChange={(e) => { setNomeConfirma(e.target.value); setMsg(null) }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void excluir() } }}
          aria-invalid={msg ? true : undefined}
          placeholder={paciente.nome} />
      </label>
      <button type="button" disabled={ocupado} onClick={() => void excluir()} style={{
        width: '100%', height: 52, borderRadius: 999, border: 'none', fontFamily: 'inherit',
        background: 'linear-gradient(180deg,#ff6b62,#e0332a)',
        boxShadow: '0 8px 24px rgba(255,69,58,.35),inset 1.5px 1.5px 1px rgba(255,255,255,.3)',
        fontSize: 16, fontWeight: 700, color: '#fff', boxSizing: 'border-box',
        cursor: ocupado ? 'default' : 'pointer', opacity: ocupado ? 0.5 : 1,
      }}>{ocupado ? 'Apagando…' : 'Apagar definitivamente'}</button>
      <div style={{ display: 'flex', justifyContent: 'center' }}>
        <Secundaria onClick={() => setConfirmando(false)} disabled={ocupado}>Cancelar</Secundaria>
      </div>
      {msg && (
        <div role="status" style={{ fontSize: 13, color: '#ffb5b0' }}>{msg}</div>
      )}
    </div>
  )
}

/** Troca de paciente. `<select>` nativo: o iOS já dá a roleta e a acessibilidade. */
export function BarraPaciente({ pacientes, selecionado, escolher, onNovo, onEditar }: {
  pacientes: Paciente[]
  selecionado: Paciente
  escolher: (id: string) => void
  onNovo: () => void
  onEditar: () => void
}) {
  const anos = idade(selecionado.data_nascimento)
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 14 }}>
      <select value={selecionado.id} aria-label="Paciente"
        onChange={(e) => (e.target.value === 'novo' ? onNovo() : escolher(e.target.value))}
        style={{ ...campo, flex: 1, height: 40, fontWeight: 600, appearance: 'none' }}>
        {pacientes.map((p) => (
          <option key={p.id} value={p.id} style={{ color: '#000' }}>
            {p.nome}{p.sou_eu ? ' (você)' : ''}
          </option>
        ))}
        <option value="novo" style={{ color: '#000' }}>+ Novo paciente…</option>
      </select>
      {anos !== null && (
        <span style={{ fontSize: 13, color: 'rgba(235,235,245,.45)' }}>{anos} anos</span>
      )}
      <button type="button" onClick={onEditar} aria-label="Editar paciente" style={{
        ...campo, width: 40, height: 40, padding: 0, cursor: 'pointer', fontSize: 15,
      }}>✎</button>
    </div>
  )
}
