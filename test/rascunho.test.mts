// Rascunho offline: persistir, fundir patch, e sincronizar sem violar crises_uma_ativa.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  chaveRascunho, idLocal, ehIdLocal, ehErroRede, mesclarPatch,
  lerRascunho, gravarRascunho, apagarRascunho, rascunhoCriar, acumularPatch,
  criseDoRascunho, comRascunho, planoSync,
} from '../src/rascunho.ts'
import type { Crise, FormBanco } from '../src/lib/tipos.ts'
import type { Store } from '../src/sessao.ts'

const store = (): Store & { map: Map<string, string> } => {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => { map.set(k, v) },
    removeItem: (k) => { map.delete(k) },
  }
}

const form: FormBanco = {
  intensidade: 'Moderada', localizacao: 'Bilateral', carater: 'Pulsátil',
  sintomas: ['Náusea'], sono_horas: 7, gatilhos: ['Estresse'],
  detalhes: { Estresse: ['prova'] }, medicacao: '',
}

const crise = (id: string, extra: Partial<Crise> = {}): Crise => ({
  id, inicio: '2025-08-05T18:00:00Z', fim: null, user_id: 'u1', paciente_id: 'p1',
  intensidade: 'Leve', localizacao: 'Esq.', carater: 'Pressão',
  sintomas: [], sono_horas: 8, gatilhos: [], detalhes: {}, medicacao: '', alivio: null,
  ...extra,
})

test('chave e id local são estáveis por paciente', () => {
  assert.equal(chaveRascunho('p1'), 'diario:rascunho:p1')
  assert.equal(idLocal('p1'), 'local:p1')
  assert.equal(ehIdLocal('local:p1'), true)
  assert.equal(ehIdLocal('a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'), false)
})

test('ehErroRede reconhece offline e falha de fetch, não 4xx', () => {
  assert.equal(ehErroRede(null, false), true)
  assert.equal(ehErroRede({ message: 'Failed to fetch' }, true), true)
  assert.equal(ehErroRede({ message: 'TypeError: NetworkError when attempting to fetch resource.' }, true), true)
  assert.equal(ehErroRede({ message: 'timeout' }, true), true)
  assert.equal(ehErroRede({ status: 0, message: 'x' }, true), true)
  assert.equal(ehErroRede({ message: 'duplicate key value violates unique constraint' }, true), false)
  assert.equal(ehErroRede({ message: 'JWT expired' }, true), false)
  assert.equal(ehErroRede(null, true), false)
})

test('mesclarPatch: o mais novo ganha por chave', () => {
  assert.deepEqual(
    mesclarPatch({ intensidade: 'Leve', medicacao: 'A' }, { intensidade: 'Intensa' }),
    { intensidade: 'Intensa', medicacao: 'A' },
  )
})

test('grava, lê e apaga no store', () => {
  const s = store()
  const r = rascunhoCriar('p1', form, '2025-08-05T18:00:00Z', '2025-08-05T18:00:01Z')
  assert.equal(gravarRascunho(r, s), true)
  assert.deepEqual(lerRascunho('p1', s), r)
  assert.equal(lerRascunho('p2', s), null)
  apagarRascunho('p1', s)
  assert.equal(lerRascunho('p1', s), null)
})

test('JSON inválido ou versão errada some sem estourar', () => {
  const s = store()
  s.setItem(chaveRascunho('p1'), '{')
  assert.equal(lerRascunho('p1', s), null)
  s.setItem(chaveRascunho('p1'), JSON.stringify({ versao: 99, pacienteId: 'p1' }))
  assert.equal(lerRascunho('p1', s), null)
})

test('acumularPatch em criar local funde no mesmo rascunho', () => {
  const base = rascunhoCriar('p1', form, '2025-08-05T18:00:00Z', 't0')
  const depois = acumularPatch(base, 'p1', idLocal('p1'), { intensidade: 'Intensa', medicacao: 'Dipirona' }, 't1')
  assert.equal(depois.tipo, 'criar')
  if (depois.tipo !== 'criar') return
  assert.equal(depois.patch.intensidade, 'Intensa')
  assert.equal(depois.patch.medicacao, 'Dipirona')
  assert.equal(depois.atualizadoEm, 't1')
})

test('acumularPatch sem rascunho abre um de atualizar', () => {
  const r = acumularPatch(null, 'p1', 'c1', { sintomas: ['Aura'] }, 't1')
  assert.equal(r.tipo, 'atualizar')
  if (r.tipo !== 'atualizar') return
  assert.equal(r.criseId, 'c1')
  assert.deepEqual(r.patch, { sintomas: ['Aura'] })
})

test('criseDoRascunho monta a linha local com patch por cima do form', () => {
  const r = {
    ...rascunhoCriar('p1', form, '2025-08-05T18:00:00Z'),
    patch: { intensidade: 'Intensa' as const, medicacao: 'X' },
  }
  const c = criseDoRascunho(r, 'u1')
  assert.equal(c.id, 'local:p1')
  assert.equal(c.intensidade, 'Intensa')
  assert.equal(c.medicacao, 'X')
  assert.equal(c.fim, null)
  assert.equal(c.localizacao, 'Bilateral')
})

test('comRascunho: criar sem ativo entra na lista; com ativo funde nele', () => {
  const r = rascunhoCriar('p1', form, '2025-08-10T09:00:00Z')
  assert.equal(comRascunho([], r, 'u1')[0]!.id, 'local:p1')

  const ativa = crise('c1', { fim: null, intensidade: 'Leve' })
  const fundida = comRascunho([ativa], r, 'u1')
  assert.equal(fundida.length, 1)
  assert.equal(fundida[0]!.id, 'c1')
  assert.equal(fundida[0]!.intensidade, 'Moderada')
})

test('comRascunho: atualizar aplica o patch na linha certa', () => {
  const A = crise('a')
  const B = crise('b', { inicio: '2025-08-01T14:00:00Z' })
  const r = acumularPatch(null, 'p1', 'a', { medicacao: 'Ibuprofeno' })
  const depois = comRascunho([A, B], r)
  assert.equal(depois[0]!.medicacao, 'Ibuprofeno')
  assert.equal(depois[1]!.medicacao, '')
})

test('planoSync: criar sem ativo → inserir; com ativo → atualizar (uma_ativa)', () => {
  const r = {
    ...rascunhoCriar('p1', form, '2025-08-10T09:00:00Z'),
    patch: { medicacao: 'Dipirona' },
  }
  const sem = planoSync(r, [])
  assert.equal(sem.acao, 'inserir')
  if (sem.acao === 'inserir') {
    assert.equal(sem.inicio, '2025-08-10T09:00:00Z')
    assert.equal(sem.campos.medicacao, 'Dipirona')
    assert.equal(sem.campos.intensidade, 'Moderada')
  }

  const com = planoSync(r, [crise('c-server')])
  assert.equal(com.acao, 'atualizar')
  if (com.acao === 'atualizar') {
    assert.equal(com.criseId, 'c-server')
    assert.equal(com.campos.intensidade, 'Moderada')
  }
})

test('planoSync: atualizar some se a crise foi apagada; nop se patch vazio', () => {
  const r = acumularPatch(null, 'p1', 'gone', { intensidade: 'Intensa' })
  assert.equal(planoSync(r, [crise('other')]).acao, 'nop')

  const vazio = acumularPatch(null, 'p1', 'a', {})
  assert.equal(planoSync(vazio, [crise('a')]).acao, 'nop')
})

test('planoSync: criar já encerrada offline (fim no patch) ainda insere fechada', () => {
  const r = {
    ...rascunhoCriar('p1', form, '2025-08-10T09:00:00Z'),
    patch: { fim: '2025-08-10T11:00:00Z', alivio: 'Parcial' as const },
  }
  const p = planoSync(r, [])
  assert.equal(p.acao, 'inserir')
  if (p.acao === 'inserir') {
    assert.equal(p.campos.fim, '2025-08-10T11:00:00Z')
    assert.equal(p.campos.alivio, 'Parcial')
  }
})
