import React, { useEffect, useState } from 'react';
import { COR, s, fmtData, fmtMoeda, fmtNum } from '../comum';
import { Painel } from '../ui';
import { sup, Janela } from './base';

/**
 * Suprimentos › Painel de compras: gestão à vista e avaliação das compras. O cálculo está em
 * server/suprimentos/indicadores.js; aqui só a apresentação.
 * Cores das séries (validadas para daltonismo): azul = pelo fluxo (com cotação), laranja = pedido direto (fora dos compradores).
 */

const AZUL = '#257de0';
const LARANJA = '#f47230';
const VERDE = COR.verdeForte;
const PERIODOS = [['mes', 'Este mês'], ['30', 'Últimos 30 dias'], ['90', 'Últimos 90 dias'], ['ano', 'Este ano'], ['tudo', 'Desde o início']];
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const nomeMes = (m) => `${MESES[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}`;
const pc = (n) => `PC-${String(n).padStart(5, '0')}`;
const R = (v) => fmtMoeda(v, 'R$', { compacto: true });
const pctTxt = (v) => (v == null ? '–' : `${fmtNum(v, v >= 10 || v === 0 ? 0 : 1)}%`);
const diasTxt = (v) => (v == null ? '–' : v * 24 < 1 ? 'menos de 1 h' : v < 1 ? `${fmtNum(v * 24, 0)} h` : `${fmtNum(v, 1)} dias`);

const grade = (min) => ({ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))`, gap: 14 });
const rotulo = { fontSize: 11, fontWeight: 700, letterSpacing: 0.4, textTransform: 'uppercase', color: COR.suave };

/** Número-destaque: rótulo, valor grande e a linha de apoio. `alerta`: ícone + texto (nunca só a cor). */
function Numero({ titulo, valor, apoio, alerta, ajuda }) {
  return (
    <div style={{ ...s.painel, padding: '16px 18px', marginBottom: 0 }} title={ajuda}>
      <div style={rotulo}>{titulo}</div>
      <div style={{ fontSize: 26, fontWeight: 800, margin: '6px 0 2px', fontVariantNumeric: 'tabular-nums', color: COR.texto }}>{valor}</div>
      {apoio && <div style={{ fontSize: 12, color: COR.suave }}>{apoio}</div>}
      {alerta && <div style={{ fontSize: 12, fontWeight: 700, color: alerta.cor, marginTop: 6 }}>{alerta.icone} {alerta.texto}</div>}
    </div>
  );
}

/** Barra horizontal de um ranking: nome, barra proporcional ao maior e o valor escrito ao lado (sem depender da cor). */
function Ranking({ itens, cor = VERDE, valor = (x) => R(x.valor), extra, vazio = 'Nada no período.' }) {
  if (!itens.length) return <div style={s.aviso}>{vazio}</div>;
  const max = Math.max(...itens.map((x) => x.valor || 0), 1);
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {itens.map((x) => (
        <div key={x.chave} title={`${x.nome}: ${R(x.valor)} · ${x.n} pedido(s)${x.pct != null ? ` · ${pctTxt(x.pct)} do total` : ''}`}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13, marginBottom: 3 }}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.nome}</span>
            <span style={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{valor(x)}{extra ? <span style={{ fontWeight: 400, color: COR.suave }}> · {extra(x)}</span> : null}</span>
          </div>
          <div style={{ height: 8, background: COR.trilha, borderRadius: 4 }}>
            <div style={{ width: `${Math.max(2, ((x.valor || 0) / max) * 100)}%`, height: 8, background: cor, borderRadius: 4 }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Ranking em colunas (nome · pedidos · valor · %): clique em "Pedidos" ou "Valor" para ordenar; a barra acompanha a
 * coluna escolhida. Mostra os 10 primeiros e "Ver todos".
 */
function RankingOrdenavel({ itens, rotuloNome, cor = VERDE, vazio = 'Nada no período.', colunaN = 'Pedidos', detalhe = null, dicaDetalhe = '' }) {
  const [ordem, setOrdem] = useState('valor');
  const [aberto, setAberto] = useState(null); // linha aberta (com `detalhe`): clique no nome
  const [todos, setTodos] = useState(false);
  if (!itens.length) return <div style={s.aviso}>{vazio}</div>;
  const chave = (x) => (ordem === 'n' ? x.n : x.valor || 0);
  const lista = [...itens].sort((a, b) => chave(b) - chave(a) || (b.valor || 0) - (a.valor || 0));
  const max = Math.max(...lista.map(chave), 1);
  const vistos = todos ? lista : lista.slice(0, 10);
  const colunas = '1fr 80px 110px 56px';
  const cab = (k, texto) => (
    <button type="button" onClick={() => setOrdem(k)} title={`Ordenar por ${texto.toLowerCase()}`}
      style={{ ...rotulo, border: 'none', background: 'none', padding: 0, cursor: 'pointer', textAlign: 'right', color: ordem === k ? COR.texto : COR.suave,
        textDecoration: ordem === k ? 'underline' : 'none', textUnderlineOffset: 3 }}>
      {texto} {ordem === k ? '▼' : ''}
    </button>
  );
  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: colunas, gap: 10, padding: '0 0 8px', borderBottom: `1px solid ${COR.linha}`, marginBottom: 8 }}>
        <span style={rotulo}>{rotuloNome}</span>{cab('n', colunaN)}{cab('valor', 'Valor')}<span style={{ ...rotulo, textAlign: 'right' }}>%</span>
      </div>
      <div style={{ display: 'grid', gap: 9 }}>
        {vistos.map((x) => (
          <React.Fragment key={x.chave}>
          <div style={{ display: 'grid', gridTemplateColumns: colunas, gap: 10, alignItems: 'center', fontSize: 13, cursor: detalhe ? 'pointer' : 'default' }}
            onClick={detalhe ? () => setAberto((a) => (a === x.chave ? null : x.chave)) : undefined}
            title={detalhe ? (aberto === x.chave ? 'Clique para fechar' : dicaDetalhe) : undefined}>
            <div style={{ minWidth: 0 }}>
              <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginBottom: 3 }} title={detalhe ? undefined : x.nome}>
                {detalhe && <span style={{ display: 'inline-block', width: 14, color: COR.suave, fontSize: 11 }}>{aberto === x.chave ? '▾' : '▸'}</span>}{x.nome}
              </div>
              <div style={{ height: 7, background: COR.trilha, borderRadius: 4 }}>
                <div style={{ width: `${Math.max(2, (chave(x) / max) * 100)}%`, height: 7, background: cor, borderRadius: 4 }} />
              </div>
            </div>
            <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: ordem === 'n' ? 700 : 400 }}>{x.n}</span>
            <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: ordem === 'valor' ? 700 : 400 }}>{R(x.valor)}</span>
            <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: COR.suave }}>{pctTxt(x.pct)}</span>
          </div>
          {detalhe && aberto === x.chave && (
            <div style={{ margin: '0 0 6px 14px', padding: '8px 12px', background: COR.fundo, borderRadius: 10 }}>{detalhe(x)}</div>
          )}
          </React.Fragment>
        ))}
      </div>
      {lista.length > 10 && (
        <button type="button" onClick={() => setTodos((v) => !v)} style={{ ...s.botaoSec, marginTop: 12, padding: '5px 12px', fontSize: 12 }}>
          {todos ? 'Ver só os 10 primeiros' : `Ver todos (${lista.length})`}
        </button>
      )}
    </div>
  );
}

/**
 * Quadro "Compras acima do menor preço cotado": itens em que se escolheu uma proposta mais cara que a menor da cotação.
 * Mostra quanto se pagou a mais e, item a item, o preço pago, o menor preço cotado (e de quem) e a diferença.
 */
function AcimaDoMenor({ ec }) {
  const [todos, setTodos] = useState(false);
  const lista = ec.itens_acima || [];
  const preco = (v) => fmtMoeda(v, 'R$', { casas: 2 });
  const total = lista.reduce((t0, x) => t0 + (x.diferenca || 0), 0);
  const pedidos = new Set(lista.map((x) => x.pedido_id)).size;
  const vistos = todos ? lista : lista.slice(0, 10);
  const destaque = (valor, texto) => (
    <div><div style={{ fontSize: 24, fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: COR.texto }}>{valor}</div><div style={{ fontSize: 12, color: COR.suave }}>{texto}</div></div>
  );
  return (
    <Painel titulo="Compras acima do menor preço cotado" semRolagem
      subtitulo="Itens em que o comprador escolheu uma proposta mais cara que a menor da cotação (por prazo, marca ou frete).">
      {!lista.length ? <div style={s.aviso}>✓ Nenhum item comprado acima do menor preço cotado no período.</div> : (
        <>
          <div style={{ display: 'flex', gap: 40, flexWrap: 'wrap', marginBottom: 16 }}>
            {destaque(R(total), 'pago a mais que o menor preço')}
            {destaque(String(lista.length), lista.length === 1 ? 'item' : 'itens')}
            {destaque(String(pedidos), pedidos === 1 ? 'pedido' : 'pedidos')}
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={s.tabela}>
              <thead>
                <tr>
                  <th style={s.th}>Item</th><th style={s.th}>Comprado de</th><th style={{ ...s.th, ...s.num }}>Preço pago</th>
                  <th style={{ ...s.th, ...s.num }}>Menor preço cotado</th><th style={{ ...s.th, ...s.num }}>Diferença</th><th style={{ ...s.th, ...s.num }}>A mais</th>
                </tr>
              </thead>
              <tbody>
                {vistos.map((x) => (
                  <tr key={`${x.pedido_id}-${x.item}`}>
                    <td style={s.td}><span style={{ fontWeight: 600 }}>{x.item}</span><div style={{ fontSize: 11, color: COR.suave }}>{pc(x.numero)} · {fmtNum(x.quantidade, x.quantidade % 1 ? 2 : 0)} {x.unidade || ''}</div></td>
                    <td style={s.td}>{x.fornecedor}</td>
                    <td style={{ ...s.td, ...s.num, whiteSpace: 'nowrap' }}>{preco(x.preco)}</td>
                    <td style={{ ...s.td, ...s.num }}><span style={{ whiteSpace: 'nowrap' }}>{preco(x.menor_preco)}</span><div style={{ fontSize: 11, color: COR.suave }}>{x.menor_fornecedor || '–'}</div></td>
                    <td style={{ ...s.td, ...s.num, color: COR.suave, whiteSpace: 'nowrap' }}>{x.menor_preco ? `+${pctTxt(((x.preco - x.menor_preco) / x.menor_preco) * 100)}` : '–'}</td>
                    <td style={{ ...s.td, ...s.num, fontWeight: 700, whiteSpace: 'nowrap' }}>{preco(x.diferenca)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {lista.length > 10 && (
            <button type="button" onClick={() => setTodos((v) => !v)} style={{ ...s.botaoSec, marginTop: 12, padding: '5px 12px', fontSize: 12 }}>
              {todos ? 'Ver só os 10 primeiros' : `Ver todos (${lista.length})`}
            </button>
          )}
        </>
      )}
    </Painel>
  );
}

/** Pedidos do fluxo que ficaram abaixo do mínimo de propostas da regra (clique abre a lista); dispensados pelo valor à parte. */
function ForaDaRegra({ rg }) {
  const [aberto, setAberto] = useState(false);
  const linha = { fontSize: 12, color: COR.suave, marginTop: 12 };
  return (
    <>
      {rg.fora.length > 0 ? (
        <button type="button" onClick={() => setAberto(true)} title="Clique para ver os pedidos"
          style={{ ...linha, border: 'none', background: 'none', padding: 0, cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit', display: 'block' }}>
          <span style={{ display: 'inline-block', width: 14, fontSize: 11 }}>▸</span>
          <strong style={{ color: COR.texto }}>{rg.fora.length}</strong> pedido(s) com menos de {rg.minimo} propostas · <strong style={{ color: COR.texto }}>{R(rg.fora.reduce((t0, p) => t0 + p.valor, 0))}</strong>
        </button>
      ) : rg.sujeitos > 0 && <div style={linha}>✓ Todos os pedidos dentro da regra.</div>}
      {rg.dispensados > 0 && <div style={{ ...linha, marginTop: 4 }}>{rg.dispensados} pedido(s) abaixo de {R(rg.a_partir_de)} dispensados da regra ({R(rg.valor_dispensado)}).</div>}
      {aberto && (
        <Janela titulo={`Pedidos com menos de ${rg.minimo} propostas`} largura={820} aoFechar={() => setAberto(false)}
          subtitulo={`Regra: ${rg.minimo} ou mais propostas${rg.a_partir_de > 0 ? ` nos pedidos de ${R(rg.a_partir_de)} para cima` : ''}.`}>
          <table style={s.tabela}>
            <thead><tr><th style={s.th}>Pedido</th><th style={s.th}>Fornecedor</th><th style={s.th}>Comprador</th><th style={{ ...s.th, ...s.num }}>Propostas</th><th style={{ ...s.th, ...s.num }}>Valor</th></tr></thead>
            <tbody>
              {rg.fora.map((p) => (
                <tr key={p.id}>
                  <td style={{ ...s.td, fontWeight: 700, whiteSpace: 'nowrap' }}>{pc(p.numero)}<div style={{ fontSize: 11, color: COR.suave, fontWeight: 400 }}>{fmtData(p.aprovado_em)}</div></td>
                  <td style={s.td}>{p.fornecedor}</td>
                  <td style={s.td}>{p.comprador || '–'}</td>
                  <td style={{ ...s.td, ...s.num }}>{p.propostas}</td>
                  <td style={{ ...s.td, ...s.num, fontWeight: 700, whiteSpace: 'nowrap' }}>{fmtMoeda(p.valor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Janela>
      )}
    </>
  );
}

/** Dentro de uma categoria: os fornecedores; clique num fornecedor para ver os itens comprados dele. */
function FornecedoresDaCategoria({ categoria }) {
  const [aberto, setAberto] = useState(null);
  const colunas = '1fr 70px 100px 56px';
  const qtd = (v) => fmtNum(v, v % 1 ? 2 : 0);
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <div style={{ display: 'grid', gridTemplateColumns: colunas, gap: 10, ...rotulo }}>
        <span>Fornecedor</span><span style={{ textAlign: 'right' }}>Pedidos</span><span style={{ textAlign: 'right' }}>Valor</span><span style={{ textAlign: 'right' }}>%</span>
      </div>
      {categoria.fornecedores.map((f) => (
        <React.Fragment key={f.chave}>
          <div style={{ display: 'grid', gridTemplateColumns: colunas, gap: 10, fontSize: 12.5, cursor: 'pointer' }}
            onClick={(e) => { e.stopPropagation(); setAberto((a) => (a === f.chave ? null : f.chave)); }}
            title={aberto === f.chave ? 'Clique para fechar' : 'Clique para ver os itens'}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              <span style={{ display: 'inline-block', width: 14, color: COR.suave, fontSize: 11 }}>{aberto === f.chave ? '▾' : '▸'}</span>{f.nome}
            </span>
            <span style={{ textAlign: 'right' }}>{f.n}</span>
            <span style={{ textAlign: 'right', fontWeight: 700 }}>{R(f.valor)}</span>
            <span style={{ textAlign: 'right', color: COR.suave }}>{pctTxt(f.pct)}</span>
          </div>
          {aberto === f.chave && (
            <div style={{ margin: '2px 0 6px 14px', padding: '8px 12px', background: COR.cartao, border: `1px solid ${COR.linha}`, borderRadius: 8 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 100px 100px', gap: 10, ...rotulo, marginBottom: 6 }}>
                <span>Item</span><span style={{ textAlign: 'right' }}>Quantidade</span><span style={{ textAlign: 'right' }}>Preço médio</span><span style={{ textAlign: 'right' }}>Valor</span>
              </div>
              <div style={{ display: 'grid', gap: 6 }}>
                {(f.itens || []).map((i) => (
                  <div key={i.chave} style={{ display: 'grid', gridTemplateColumns: '1fr 90px 100px 100px', gap: 10, fontSize: 12.5, alignItems: 'start' }}>
                    <span style={{ minWidth: 0 }}>{i.nome}<div style={{ fontSize: 11, color: COR.suave }}>{i.pedidos.map(pc).join(', ')}</div></span>
                    <span style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{qtd(i.quantidade)} {i.unidade || ''}</span>
                    <span style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{i.preco_medio != null ? fmtMoeda(i.preco_medio, 'R$', { casas: 2 }) : '–'}</span>
                    <span style={{ textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>{R(i.valor)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </React.Fragment>
      ))}
    </div>
  );
}

/** Valor por mês, empilhado: fluxo (azul) e direto (laranja), com legenda, total escrito e dica ao passar o mouse. */
function GraficoMeses({ meses }) {
  const [dica, setDica] = useState(null);
  if (!meses.length) return <div style={s.aviso}>Nenhum pedido aprovado no período.</div>;
  const max = Math.max(...meses.map((m) => m.fluxo + m.direto), 1);
  const ALT = 150;
  return (
    <div>
      <div style={{ display: 'flex', gap: 16, fontSize: 12, marginBottom: 10 }}>
        {[[AZUL, 'Pelo fluxo (com cotação)'], [LARANJA, 'Pedido direto (fora dos compradores)']].map(([c, t]) => (
          <span key={t} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span style={{ width: 10, height: 10, borderRadius: 3, background: c }} />{t}</span>
        ))}
      </div>
      <div style={{ position: 'relative', display: 'flex', alignItems: 'flex-end', gap: 10, height: ALT + 44, borderBottom: `1px solid ${COR.borda}`, paddingTop: 4 }}
        onMouseLeave={() => setDica(null)}>
        {meses.map((m) => {
          const tot = m.fluxo + m.direto;
          const hF = (m.fluxo / max) * ALT;
          const hD = (m.direto / max) * ALT;
          return (
            <div key={m.mes} style={{ flex: '1 1 0', maxWidth: 90, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', height: '100%', cursor: 'default' }}
              onMouseEnter={() => setDica(m)}>
              <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 4, fontVariantNumeric: 'tabular-nums' }}>{R(tot)}</div>
              <div style={{ width: '70%', display: 'flex', flexDirection: 'column', gap: m.direto > 0 && m.fluxo > 0 ? 2 : 0 }}>
                {m.direto > 0 && <div style={{ height: Math.max(hD, 3), background: LARANJA, borderRadius: '4px 4px 0 0' }} />}
                {m.fluxo > 0 && <div style={{ height: Math.max(hF, 3), background: AZUL, borderRadius: m.direto > 0 ? 0 : '4px 4px 0 0' }} />}
              </div>
            </div>
          );
        })}
        {dica && (
          <div style={{ position: 'absolute', top: 0, right: 0, background: '#fff', border: `1px solid ${COR.borda}`, borderRadius: 10, padding: '8px 12px', fontSize: 12, boxShadow: '0 6px 20px rgba(0,0,0,0.08)', pointerEvents: 'none' }}>
            <strong>{nomeMes(dica.mes)}</strong> · {R(dica.fluxo + dica.direto)}
            <div>Fluxo: {R(dica.fluxo)} ({dica.n_fluxo})</div>
            <div>Direto: {R(dica.direto)} ({dica.n_direto}) · {pctTxt(dica.fluxo + dica.direto ? (dica.direto / (dica.fluxo + dica.direto)) * 100 : null)}</div>
          </div>
        )}
      </div>
      <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
        {meses.map((m) => <div key={m.mes} style={{ flex: '1 1 0', maxWidth: 90, textAlign: 'center', fontSize: 12, color: COR.suave }}>{nomeMes(m.mes)}</div>)}
      </div>
    </div>
  );
}

/** Ciclo por etapa: mediana de cada etapa numa barra, para ver onde a compra demora. */
function Ciclo({ ciclo }) {
  const max = Math.max(...ciclo.etapas.map((e) => e.mediana || 0), 0.5);
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {ciclo.etapas.map((e, i) => (
        <div key={e.chave} title={`${e.ajuda} · mediana ${diasTxt(e.mediana)} · média ${diasTxt(e.media)} · ${e.n} caso(s)`}
          style={{ display: 'grid', gridTemplateColumns: '24px 190px 1fr 90px', alignItems: 'center', gap: 10, fontSize: 13 }}>
          <span style={{ width: 22, height: 22, borderRadius: 999, background: COR.verdeClaro, color: VERDE, fontWeight: 800, fontSize: 12, display: 'grid', placeItems: 'center' }}>{i + 1}</span>
          <span>{e.nome}<span style={{ display: 'block', fontSize: 11, color: COR.suave }}>{e.ajuda}</span></span>
          <div style={{ height: 10, background: COR.trilha, borderRadius: 4 }}>
            <div style={{ width: `${e.mediana ? Math.max(2, (e.mediana / max) * 100) : 0}%`, height: 10, background: VERDE, borderRadius: 4 }} />
          </div>
          <strong style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{diasTxt(e.mediana)}</strong>
        </div>
      ))}
      <div style={{ fontSize: 12, color: COR.suave }}>Mediana de cada etapa (metade das compras leva menos que isso). Passe o mouse para ver a média e quantos casos.</div>
    </div>
  );
}

export default function Indicadores() {
  const [atalho, setAtalho] = useState('90');
  const [fazenda, setFazenda] = useState('');
  const [d, setD] = useState(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    setErro('');
    sup(`/indicadores?atalho=${atalho}${fazenda ? `&fazenda=${fazenda}` : ''}`).then(setD).catch((e) => setErro(e.message));
  }, [atalho, fazenda]);

  const filtros = (
    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 14 }}>
      <label style={rotulo}>Período
        <select style={{ ...s.select, display: 'block', marginTop: 4 }} value={atalho} onChange={(e) => setAtalho(e.target.value)}>
          {PERIODOS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        </select>
      </label>
      {d && d.fazendas.length > 1 && (
        <label style={rotulo}>Fazenda
          <select style={{ ...s.select, display: 'block', marginTop: 4 }} value={fazenda} onChange={(e) => setFazenda(e.target.value)}>
            <option value="">Todas</option>
            {d.fazendas.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
          </select>
        </label>
      )}
      {d && <span style={{ fontSize: 12, color: COR.suave, paddingBottom: 12 }}>{d.periodo.de ? `${fmtData(d.periodo.de)} a ${fmtData(d.periodo.ate)}` : `até ${fmtData(d.periodo.ate)}`} · pedidos pela data de aprovação</span>}
    </div>
  );
  if (erro) return <div>{filtros}<div style={s.erro}>{erro}</div></div>;
  if (!d) return <div>{filtros}<div style={s.aviso}>Carregando…</div></div>;

  const { resumo: r, fora, concorrencia: cc, economia: ec } = d;
  const rg = cc.regra;
  const acima = fora.pct_valor != null && fora.pct_valor > fora.referencia;
  return (
    <div>
      {filtros}

      {/* 1. compras fora dos compradores */}
      <section style={{ ...s.painel, borderLeft: `5px solid ${LARANJA}` }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', marginBottom: 14 }}>
          <div>
            <h2 style={s.secao}>Compras fora dos compradores</h2>
            <div style={{ ...s.aviso, marginTop: 4 }}>Pedidos diretos: compra feita por outra pessoa, sem solicitação nem cotação. No mercado, o acompanhado é manter abaixo de {fora.referencia}% do valor.</div>
          </div>
        </div>
        <div style={{ ...grade(170), marginBottom: 16 }}>
          <Numero titulo="Do valor comprado" valor={pctTxt(fora.pct_valor)} apoio={`${R(fora.valor)} de ${R(r.valor)}`}
            alerta={fora.pct_valor == null ? null : acima ? { icone: '▲', texto: `acima da referência de ${fora.referencia}%`, cor: '#b45309' } : { icone: '✓', texto: `dentro da referência de ${fora.referencia}%`, cor: VERDE }} />
          <Numero titulo="Dos pedidos" valor={pctTxt(fora.pct_n)} apoio={`${fora.n} de ${r.pedidos} pedido(s)`} />
          <div style={{ ...s.painel, padding: '16px 18px', marginBottom: 0 }}>
            <div style={{ ...rotulo, marginBottom: 10 }}>Responsável pela compra</div>
            <Ranking itens={fora.por_responsavel} cor={LARANJA} extra={(x) => `${x.n} pedido(s)`} vazio="Nenhum pedido direto no período." />
          </div>
        </div>
        {fora.lista.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <table style={s.tabela}>
              <thead>
                <tr><th style={s.th}>Pedido</th><th style={s.th}>Nota fiscal</th><th style={s.th}>Responsável pela compra</th><th style={s.th}>Lançado por</th><th style={s.th}>Fornecedor</th><th style={s.th}>Para</th><th style={{ ...s.th, ...s.num }}>Valor</th></tr>
              </thead>
              <tbody>
                {fora.lista.map((p) => (
                  <tr key={p.id}>
                    <td style={{ ...s.td, fontWeight: 700, whiteSpace: 'nowrap' }}>{pc(p.numero)}</td>
                    <td style={{ ...s.td, whiteSpace: 'nowrap' }}>{p.nota_emissao ? fmtData(p.nota_emissao) : '–'}{p.nota_numero && <div style={{ fontSize: 11, color: COR.suave }}>NF {p.nota_numero}</div>}</td>
                    <td style={s.td}>{p.responsavel || '–'}</td>
                    <td style={s.td}>{p.lancado_por || '–'}<div style={{ fontSize: 11, color: COR.suave }}>em {fmtData(p.lancado_em)}</div></td>
                    <td style={s.td}>{p.fornecedor}{p.observacao && <div style={{ fontSize: 12, color: COR.suave, fontStyle: 'italic', marginTop: 2 }}>“{p.observacao}”</div>}</td>
                    <td style={{ ...s.td, fontSize: 12 }}>{[p.fazenda, p.maquina].filter(Boolean).join(' · ') || '–'}</td>
                    <td style={{ ...s.td, ...s.num, fontWeight: 700 }}>{fmtMoeda(p.valor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 2. números principais */}
      <div style={{ ...grade(260), marginBottom: 18 }}>
        <Numero titulo="Valor comprado" valor={R(r.valor)} apoio={`${r.pedidos} pedido(s) · média ${R(r.ticket)} · ${r.fornecedores} fornecedor(es)`} />
        <Numero titulo="Economia negociada" valor={R(ec.valor)} apoio={`${pctTxt(ec.pct)} abaixo da média das propostas · ${ec.itens} item(ns)`}
          ajuda="Em cada item escolhido no mapa: média das propostas recebidas menos o preço escolhido, vezes a quantidade (só itens com 2+ propostas)." />
        <Numero titulo="Compra com concorrência" valor={pctTxt(rg.pct_valor)}
          apoio={`do valor com ${rg.minimo}+ propostas${rg.a_partir_de > 0 ? ` (pedidos de ${R(rg.a_partir_de)} para cima)` : ''} · média ${fmtNum(cc.media_propostas, 1)} por cotação`}
          alerta={rg.sujeitos ? (rg.fora.length ? { icone: '▲', texto: `${rg.fora.length} pedido(s) com menos de ${rg.minimo} propostas`, cor: '#b45309' } : { icone: '✓', texto: 'todos dentro da regra', cor: VERDE }) : null}
          ajuda="Regra de concorrência (Usuários › Regra de concorrência): mínimo de propostas e o valor do pedido a partir do qual vale." />
        <Numero titulo="Solicitação → pedido aprovado" valor={diasTxt(d.ciclo.pedido.mediana)} apoio={`mediana · ${d.ciclo.pedido.n} pedido(s) do fluxo`} />
        <Numero titulo="Entrega no prazo" valor={pctTxt(d.entrega.pct)} apoio={`${d.entrega.no_prazo} de ${d.entrega.com_prazo} com prazo informado`}
          alerta={d.entrega.atrasados.length ? { icone: '⚠', texto: `${d.entrega.atrasados.length} pedido(s) atrasado(s) sem chegar`, cor: COR.vermelho } : null} />
        <Numero titulo="Solicitações urgentes" valor={pctTxt(r.pct_urgentes)} apoio={`${r.urgentes} de ${r.solicitacoes} (urgente ou alta)`}
          ajuda="Compras com prioridade urgente ou alta: muitas urgências indicam falta de planejamento." />
        <Numero titulo="Aprovados sem nota fiscal" valor={String(d.sem_nf.n)} apoio={R(d.sem_nf.valor)} />
        <Numero titulo="Divergência no recebimento" valor={pctTxt(d.conferencia.pct)} apoio={`${d.conferencia.divergentes} de ${d.conferencia.itens} item(ns) conferidos`} />
      </div>

      <div style={{ ...grade(420), marginBottom: 18 }}>
        <Painel titulo="Onde a compra demora" subtitulo="Tempo de cada etapa, da solicitação à chegada." semRolagem><Ciclo ciclo={d.ciclo} /></Painel>
        <Painel titulo="Valor comprado por mês" subtitulo="Pelo fluxo e por pedido direto." semRolagem><GraficoMeses meses={d.meses} /></Painel>
      </div>

      <div style={{ ...grade(420), marginBottom: 18 }}>
        <Painel titulo="Concorrência nas compras" semRolagem
          subtitulo={`Regra: ${rg.minimo} ou mais propostas${rg.a_partir_de > 0 ? ` nos pedidos de ${R(rg.a_partir_de)} para cima` : ''}. Cada linha: quantas propostas o comprador recebeu na cotação daquele pedido.`}>
          {(() => {
            const linhas = [
              ['3 ou mais propostas', cc.tres, VERDE], ['2 propostas', cc.duas, '#8fc97a'], ['1 proposta', cc.uma, '#c9d3cb'],
              ['Sem cotação (pedido direto)', cc.sem, LARANJA],
            ];
            const max = Math.max(...linhas.map(([, x]) => x.valor || 0), 1);
            const colunas = '1fr 70px 100px 56px';
            return (
              <div>
                <div style={{ display: 'grid', gridTemplateColumns: colunas, gap: 10, paddingBottom: 8, borderBottom: `1px solid ${COR.linha}`, marginBottom: 8 }}>
                  <span style={rotulo}>Propostas recebidas</span><span style={{ ...rotulo, textAlign: 'right' }}>Pedidos</span>
                  <span style={{ ...rotulo, textAlign: 'right' }}>Valor</span><span style={{ ...rotulo, textAlign: 'right' }}>%</span>
                </div>
                <div style={{ display: 'grid', gap: 9 }}>
                  {linhas.map(([nome, x, cor]) => (
                    <div key={nome} style={{ display: 'grid', gridTemplateColumns: colunas, gap: 10, alignItems: 'center', fontSize: 13 }}>
                      <div>
                        <div style={{ marginBottom: 3 }}>{nome}</div>
                        <div style={{ height: 7, background: COR.trilha, borderRadius: 4 }}>
                          <div style={{ width: `${x.valor ? Math.max(2, (x.valor / max) * 100) : 0}%`, height: 7, background: cor, borderRadius: 4 }} />
                        </div>
                      </div>
                      <span style={{ textAlign: 'right' }}>{x.n}</span>
                      <span style={{ textAlign: 'right', fontWeight: 700 }}>{R(x.valor)}</span>
                      <span style={{ textAlign: 'right', color: COR.suave }}>{pctTxt(x.pct_valor)}</span>
                    </div>
                  ))}
                </div>
                <ForaDaRegra rg={rg} />
              </div>
            );
          })()}
        </Painel>
        <Painel titulo="Em aberto agora" subtitulo="Independe do período." semRolagem>
          <div style={grade(150)}>
            {[[d.abertos.sol_aguardando_compra, 'solicitações aguardando compra'], [d.abertos.pedidos_em_aprovacao, `pedidos em aprovação${d.abertos.valor_em_aprovacao ? ` · ${R(d.abertos.valor_em_aprovacao)}` : ''}`],
              [d.abertos.a_receber, 'pedidos a receber'], [d.abertos.sol_em_aprovacao, 'solicitações em aprovação']].map(([n, t]) => (
              <div key={t}><div style={{ fontSize: 24, fontWeight: 800 }}>{n}</div><div style={{ fontSize: 12, color: COR.suave }}>{t}</div></div>
            ))}
          </div>
        </Painel>
      </div>

      <div style={{ marginBottom: 18 }}><AcimaDoMenor ec={ec} /></div>

      <div style={{ ...grade(420), marginBottom: 18 }}>
        <Painel titulo="Maiores fornecedores" subtitulo={`Os 5 maiores somam ${pctTxt(d.concentracao_top5)} do valor`} semRolagem>
          <RankingOrdenavel itens={d.fornecedores} rotuloNome="Fornecedor" />
        </Painel>
        <Painel titulo="Por comprador" subtitulo="Pedidos do fluxo gerados por cada comprador.">
          {d.compradores.length ? (
            <table style={s.tabela}>
              <thead><tr><th style={s.th}>Comprador</th><th style={{ ...s.th, ...s.num }}>Pedidos</th><th style={{ ...s.th, ...s.num }}>Valor</th><th style={{ ...s.th, ...s.num }}>Economia</th><th style={{ ...s.th, ...s.num }}>Ciclo</th></tr></thead>
              <tbody>
                {d.compradores.map((c) => (
                  <tr key={c.chave}>
                    <td style={{ ...s.td, fontWeight: 700 }}>{c.nome}</td>
                    <td style={{ ...s.td, ...s.num }}>{c.n}</td>
                    <td style={{ ...s.td, ...s.num }}>{R(c.valor)}</td>
                    <td style={{ ...s.td, ...s.num }}>{R(c.economia)}</td>
                    <td style={{ ...s.td, ...s.num }} title="Mediana da solicitação enviada ao pedido aprovado">{diasTxt(c.ciclo_mediano)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <div style={s.aviso}>Nenhum pedido do fluxo no período.</div>}
        </Painel>
      </div>

      <div style={{ ...grade(420), marginBottom: 18 }}>
        <Painel titulo="Máquinas e equipamentos com mais compra" subtitulo="Compras de Estoque não entram: nelas a máquina é só referência." semRolagem>
          <RankingOrdenavel itens={d.maquinas} rotuloNome="Máquina" vazio="Nenhuma compra ligada a máquina no período." />
        </Painel>
        <Painel titulo="Por categoria do item" subtitulo="Categoria do cadastro do item na SSCrop; o valor é a soma dos itens (sem frete). Clique numa categoria para ver os fornecedores e, num fornecedor, os itens." semRolagem>
          <RankingOrdenavel itens={d.categorias} rotuloNome="Categoria" dicaDetalhe="Clique para ver os fornecedores da categoria"
            detalhe={(c) => <FornecedoresDaCategoria categoria={c} />} />
          {d.por_fazenda.length > 1 && (
            <div style={{ marginTop: 18 }}>
              <div style={{ ...rotulo, marginBottom: 10 }}>Por fazenda</div>
              <Ranking itens={d.por_fazenda} extra={(x) => pctTxt(x.pct)} />
            </div>
          )}
        </Painel>
      </div>
      <div style={{ fontSize: 12, color: COR.suave }}>{r.reprovados} pedido(s) reprovado(s) e {r.cancelados} cancelado(s) no período (fora dos totais).</div>
    </div>
  );
}
