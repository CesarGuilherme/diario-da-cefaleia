import { useCallback, useEffect, useRef, useState } from 'react'
import { mensagemErroCrise } from './format.ts'
import { supabase } from './lib/supabase.ts'
import { aplicar, norm, useAoVoltar } from './sync.ts'
import {
  acumularPatch, apagarRascunho, comRascunho, ehErroRede, ehIdLocal,
  gravarRascunho, lerRascunho, planoSync, rascunhoCriar,
  type Rascunho,
} from './rascunho.ts'
import type { Alivio, Crise, FormBanco } from './lib/tipos.ts'

// Sem update otimista de propósito: é registro médico, uma escrita que falha calada
// é dado perdido. Espera o servidor e usa a linha que ele devolveu.
// Exceção: rede caída — rascunho em localStorage (ver rascunho.ts) para o fluxo
// "está doendo agora" não sumir; sincroniza ao voltar, respeitando crises_uma_ativa.
// ponytail: carrega tudo de uma vez; paginar se alguém passar de ~500 crises.

/** Tudo que a tela precisa de crises — o que as telas recebem via {...dados}. */
export type DadosCrises = ReturnType<typeof useCrises>

export function useCrises(pacienteId: string | null) {
  const [crises, setCrises] = useState<Crise[]>([])
  const [rascunho, setRascunho] = useState<Rascunho | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const syncando = useRef(false)
  // Lista "crua" do servidor — o sync decide com ela, sem o overlay do rascunho.
  const crisesRef = useRef(crises)
  crisesRef.current = crises

  const carregar = useCallback(async () => {
    if (!pacienteId) { setCrises([]); return }
    const { data, error } = await supabase.from('crises').select('*')
      .eq('paciente_id', pacienteId).order('inicio', { ascending: false })
    if (error) {
      if (!ehErroRede(error)) setErro(error.message)
    } else {
      setCrises((data as Crise[]).map(norm))
    }
    setCarregando(false)
  }, [pacienteId])

  // A lista tem de mudar sozinha: os dois celulares da casa ficam na mesma conta, e a crise
  // registrada num precisa aparecer no outro sem fechar o app. O Realtime traz cada escrita;
  // o `carregar()` do SUBSCRIBED cobre o que passou enquanto o socket esteve caído.
  useEffect(() => {
    if (!pacienteId) { setCrises([]); setRascunho(null); return }
    setCarregando(true)
    setRascunho(lerRascunho(pacienteId))
    const canal = supabase.channel(`crises:${pacienteId}`)
      .on<Crise>(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'crises', filter: `paciente_id=eq.${pacienteId}` },
        // ponytail: dois PATCHes seguidos na mesma linha (a fila do serial.ts, os sintomas da
        // crise em andamento) podem fazer um eco antigo repintar a linha por alguns
        // milissegundos — converge no eco seguinte. Se incomodar: coluna `atualizado_em` com
        // trigger, descartando evento mais velho que a linha em memória.
        (evento) => setCrises((cs) => aplicar(cs, evento)),
      )
      .subscribe((status) => { if (status === 'SUBSCRIBED') carregar() })
    return () => { supabase.removeChannel(canal) }
  }, [pacienteId, carregar])

  const guardar = useCallback((r: Rascunho | null) => {
    if (!pacienteId) return
    if (!r) apagarRascunho(pacienteId)
    else gravarRascunho(r)
    setRascunho(r)
  }, [pacienteId])

  const sincronizar = useCallback(async () => {
    if (!pacienteId || syncando.current) return
    const pendente = lerRascunho(pacienteId)
    if (!pendente) { setRascunho(null); return }
    if (typeof navigator !== 'undefined' && !navigator.onLine) return

    syncando.current = true
    try {
      // Lista fresca: o ativo pode ter nascido noutro aparelho enquanto estávamos offline.
      const { data, error: errLoad } = await supabase.from('crises').select('*')
        .eq('paciente_id', pacienteId).order('inicio', { ascending: false })
      if (errLoad) {
        if (!ehErroRede(errLoad)) setErro(errLoad.message)
        return
      }
      const lista = (data as Crise[]).map(norm)
      setCrises(lista)

      const plano = planoSync(pendente, lista)
      if (plano.acao === 'nop') {
        guardar(null)
        return
      }

      if (plano.acao === 'inserir') {
        const { data: row, error } = await supabase.from('crises')
          .insert({ ...plano.campos, paciente_id: pacienteId, inicio: plano.inicio })
          .select().single()
        if (error) {
          // Outro aparelho abriu a crise no meio do caminho — funde no ativo, não cria a 2ª.
          if (/unique|crises_uma_ativa|duplicate/i.test(error.message)) {
            const { data: deNovo } = await supabase.from('crises').select('*')
              .eq('paciente_id', pacienteId).order('inicio', { ascending: false })
            const ativa = ((deNovo as Crise[]) ?? []).map(norm).find((c) => !c.fim)
            if (ativa) {
              const { data: upd, error: errUp } = await supabase.from('crises')
                .update(plano.campos).eq('id', ativa.id).select().single()
              if (errUp) {
                if (!ehErroRede(errUp)) setErro(errUp.message)
                return
              }
              setCrises((cs) => {
                const base = cs.some((c) => c.id === ativa.id) ? cs : [ativa, ...cs]
                return base.map((c) => (c.id === ativa.id ? norm(upd as Crise) : c))
              })
              guardar(null)
              return
            }
          }
          if (!ehErroRede(error)) setErro(error.message)
          return
        }
        setCrises((cs) => [norm(row as Crise), ...cs.filter((c) => !ehIdLocal(c.id))])
        guardar(null)
        return
      }

      const { data: upd, error } = await supabase.from('crises')
        .update(plano.campos).eq('id', plano.criseId).select().single()
      if (error) {
        if (!ehErroRede(error)) setErro(error.message)
        return
      }
      setCrises((cs) => cs.map((c) => (c.id === plano.criseId ? norm(upd as Crise) : c)))
      guardar(null)
    } finally {
      syncando.current = false
    }
  }, [pacienteId, guardar])

  useAoVoltar(() => { carregar(); sincronizar() })

  useEffect(() => {
    const online = () => { sincronizar() }
    addEventListener('online', online)
    // Se já há rascunho e a rede está de pé (reload com draft), tenta logo.
    if (pacienteId && lerRascunho(pacienteId) && (typeof navigator === 'undefined' || navigator.onLine)) {
      sincronizar()
    }
    return () => removeEventListener('online', online)
  }, [pacienteId, sincronizar])

  const iniciar = useCallback(async (form: FormBanco) => {
    if (!pacienteId) return false
    // Já tem ativo (servidor ou rascunho) — a UI não deveria chamar, mas o índice único
    // no banco é a última linha de defesa.
    const vistas = comRascunho(crisesRef.current, lerRascunho(pacienteId))
    if (vistas.some((c) => !c.fim)) {
      setErro('Já existe uma crise em andamento neste paciente.')
      return false
    }

    const offline = typeof navigator !== 'undefined' && !navigator.onLine
    if (offline) {
      guardar(rascunhoCriar(pacienteId, form))
      return true
    }

    const { data, error } = await supabase.from('crises')
      .insert({ ...form, paciente_id: pacienteId, inicio: new Date().toISOString() })
      .select().single()
    if (error) {
      if (ehErroRede(error)) {
        guardar(rascunhoCriar(pacienteId, form))
        return true
      }
      setErro(error.message)
      return false
    }
    setCrises((cs) => [norm(data as Crise), ...cs])
    return true
  }, [pacienteId, guardar])

  const atualizar = useCallback(async (id: string, campos: Partial<Crise>) => {
    if (!pacienteId) return false

    if (ehIdLocal(id)) {
      const atual = lerRascunho(pacienteId)
      guardar(acumularPatch(atual, pacienteId, id, campos))
      return true
    }

    const offline = typeof navigator !== 'undefined' && !navigator.onLine
    if (offline) {
      const atual = lerRascunho(pacienteId)
      guardar(acumularPatch(atual, pacienteId, id, campos))
      return true
    }

    const { data, error } = await supabase.from('crises')
      .update(campos).eq('id', id).select().single()
    if (error) {
      if (ehErroRede(error)) {
        const atual = lerRascunho(pacienteId)
        guardar(acumularPatch(atual, pacienteId, id, campos))
        return true
      }
      setErro(mensagemErroCrise(error))
      return false
    }
    setCrises((cs) => cs.map((c) => (c.id === id ? norm(data as Crise) : c)))
    return true
  }, [pacienteId, guardar])

  // A medicação pendente vai junto: um clique no botão não é caminho garantido de blur
  // (Enter, autofill, teclado do Safari iOS), e mandar tudo num patch só evita duas
  // escritas concorrentes na mesma linha. Chave ausente = "não toque na coluna".
  const encerrar = useCallback((id: string, alivio: Alivio | null, medicacao?: string) =>
    atualizar(id, {
      fim: new Date().toISOString(), alivio,
      ...(medicacao === undefined ? {} : { medicacao }),
    }), [atualizar])

  const apagar = useCallback(async (id: string) => {
    if (ehIdLocal(id)) {
      if (pacienteId) guardar(null)
      return true
    }
    const { error } = await supabase.from('crises').delete().eq('id', id)
    if (error) {
      if (!ehErroRede(error)) setErro(error.message)
      return false
    }
    setCrises((cs) => cs.filter((c) => c.id !== id))
    if (pacienteId) {
      const r = lerRascunho(pacienteId)
      if (r?.tipo === 'atualizar' && r.criseId === id) guardar(null)
    }
    return true
  }, [pacienteId, guardar])

  const vistas = comRascunho(crises, rascunho)
  // A crise em andamento é simplesmente a linha sem `fim` — não existe um segundo
  // conceito de "active" para divergir do histórico.
  const ativa = vistas.find((c) => !c.fim) ?? null
  const encerradas = vistas.filter((c) => c.fim)

  return {
    crises: vistas,
    ativa,
    encerradas,
    carregando,
    erro,
    setErro,
    iniciar,
    atualizar,
    encerrar,
    apagar,
    /** Há escrita pendente neste aparelho — a casca mostra o banner âmbar. */
    rascunhoPendente: rascunho !== null,
  }
}
