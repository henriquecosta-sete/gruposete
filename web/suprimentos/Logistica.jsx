import React, { useEffect, useMemo, useState } from 'react';
import { COR, s, fmtData, fmtHora, fmtNum, estiloAba } from '../comum';
import { Kpi, Painel, BarraAndamento } from '../ui';
import { JanelaDetalheDireto } from './PedidoDireto';
import { sup, postar, urlSup, temPerm, lerArquivo, perguntar, Janela, Etiqueta, entrada, rotulo, botaoPeq, botaoPeqVerde, botaoPerigo, diasDesde, tdM, ObsItem, ObsSolicitacao } from './base';

/**
 * Recebimento e envio (fase 2): o pedido aprovado chega no CD (conferência por item, parcial vale),
 * e do CD vai ao destino num romaneio, com confirmação de chegada.
 */

export const SITUACAO_LOG = {
  a_receber: ['A receber', '#9a5800', '#fff1dc'], parcial: ['Recebido em parte', '#9a5800', '#fff1dc'],
  no_almox: ['No CD', '#2853a8', '#e6efff'], em_transito: ['Em trânsito', '#6b3fa0', '#f1e8fb'], entregue: ['Entregue', COR.verdeForte, COR.verdeClaro],
};
export const STATUS_ENVIO = { em_transito: ['Em trânsito', '#6b3fa0', '#f1e8fb'], entregue: ['Entregue', COR.verdeForte, COR.verdeClaro], cancelado: ['Cancelado', COR.suave, COR.trilha] };
const DIV_NOME = { ok: 'Conforme', falta: 'Falta', avaria: 'Avaria', errado: 'Item errado', sobra: 'Sobra' };
const DIV_COR = { falta: '#9a5800', avaria: COR.vermelho, errado: COR.vermelho, sobra: '#2853a8' };

const n2 = (v) => fmtNum(v, 2).replace(/,00$/, '');
const paraCampo = (v) => String(Number(v) || 0).replace('.', ',');
const soma = (lista, k) => lista.reduce((t, x) => t + (Number(x[k]) || 0), 0);
const temSaldo = (p, k) => p.saldos.some((x) => x[k] > 0.00001);
export const EtiquetaSituacao = ({ st, mapa = SITUACAO_LOG }) => { const [t, c, f] = mapa[st] || [st, COR.suave, COR.trilha]; return <Etiqueta texto={t} cor={c} fundo={f} />; };

/** Quem pode dar entrada no recebimento (a regra do servidor): no CD, Incluir (compradores, almoxarife); na fazenda, Editar (almoxarife). */
export const podeReceberPedido = (eu, p) => (p.fazenda_confirmador_id ? temPerm(eu, 'recebimento.editar') : temPerm(eu, 'recebimento.incluir') || temPerm(eu, 'recebimento.editar'));
export const rotuloReceber = (p) => (p.fazenda_confirmador_id ? 'Confirmar recebimento na fazenda' : 'Receber pedido');

/**
 * Recebimento: onde chegou (no CD, segue para o romaneio; direto na fazenda, vai para a confirmação de quem está lá) e a
 * conferência por item, com divergência, NF e foto. Entregue na fazenda e aguardando: a pessoa escolhida confere aqui.
 */
export function JanelaRecebimento({ p, divergencias, usuarios = [], eu, aoFechar, aoSalvar }) {
  // no CD: Incluir (compradores, almoxarife); na fazenda (destino final): Editar (almoxarife)
  const noCd = eu ? temPerm(eu, 'recebimento.incluir') : true;
  const naFaz = eu ? temPerm(eu, 'recebimento.editar') : true;
  const aguardaFazenda = Boolean(p.fazenda_confirmador_id);
  const [local, setLocal] = useState(aguardaFazenda || !noCd ? 'fazenda' : 'cd');
  const escolheLocal = !aguardaFazenda && noCd;
  // quem está no CD informando que o fornecedor entregou na fazenda: não confere, manda para o almoxarifado de lá confirmar
  const pedirConfirmacao = local === 'fazenda' && !aguardaFazenda && !naFaz;
  const [confirmador, setConfirmador] = useState(() => (usuarios.length === 1 ? usuarios[0].id : ''));
  const [linhas, setLinhas] = useState(() => p.saldos.map((x) => ({ ordem: x.ordem, quantidade: x.a_receber > 0 ? paraCampo(x.a_receber) : '', divergencia: 'ok', observacao: '' })));
  // pedido que já tem a nota fiscal (pedido direto lançado pela nota, ou NF já vinculada): o número vem preenchido
  const nfDoPedido = p.nota_numero ? `${p.nota_numero}${p.nota_serie ? `-${p.nota_serie}` : ''}` : '';
  const [nota, setNota] = useState(nfDoPedido);
  const [obs, setObs] = useState('');
  const [arquivo, setArquivo] = useState(null);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const muda = (i, k, v) => setLinhas((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  const salvar = async () => {
    setErro(''); setSalvando(true);
    try {
      if (pedirConfirmacao) {
        if (!confirmador) throw new Error('Escolha quem vai confirmar o recebimento na fazenda.');
        const r = await postar(`/pedidos/${p.id}/entrega-fazenda`, { confirmador_id: confirmador, observacao: obs });
        aoSalvar(`Pedido ${p.codigo} enviado para a confirmação de ${r.confirmador} na fazenda${r.alerta?.ok ? ' (alerta por e-mail enviado)' : ' (o e-mail não saiu; o aviso fica no sino do portal)'}.`);
        return;
      }
      const arq = arquivo ? await lerArquivo(arquivo) : null;
      await postar(`/pedidos/${p.id}/recebimentos`, { itens: linhas, nota_numero: nota, observacao: obs, arquivo: arq, local });
      aoSalvar(local === 'fazenda' ? `Recebimento do pedido ${p.codigo} confirmado na fazenda.` : '');
    } catch (x) { setErro(x.message); setSalvando(false); }
  };
  return (
    <Janela titulo={aguardaFazenda ? `Confirmar recebimento na fazenda · ${p.codigo}` : `Receber pedido · ${p.codigo}`}
      subtitulo={`${p.direto ? `${p.fornecedor} · ${p.destino}${p.responsavel ? ` · comprou: ${p.responsavel}` : ''}` : `${p.fornecedor} · ${p.solicitacao} · destino: ${p.destino}`}${nfDoPedido ? ` · NF ${nfDoPedido}` : ''}`} largura={980} aoFechar={aoFechar}>
      <ObsSolicitacao t={p.sol_observacao} apr={p.sol_aprovacao_obs} aprNome={p.sol_aprovador} />
      {escolheLocal && (
        <div style={{ marginBottom: 12 }}>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Onde o fornecedor entregou?</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            {[['cd', 'No CD (cidade)', 'Confira agora, item a item. Depois segue para o destino num romaneio.'],
              ['fazenda', 'Direto na fazenda', 'Não passa pelo CD nem por romaneio: o almoxarifado da fazenda confere e confirma o que chegou.']].map(([k, t, d]) => (
              <button key={k} type="button" onClick={() => setLocal(k)} style={{ textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit', borderRadius: 12, padding: '12px 14px',
                border: `2px solid ${local === k ? COR.verde : COR.borda}`, background: local === k ? COR.verdeClaro : '#fff' }}>
                <div style={{ fontWeight: 800, fontSize: 14, color: local === k ? COR.verdeForte : COR.texto }}>{local === k ? '● ' : '○ '}{t}</div>
                <div style={{ fontSize: 12.5, color: COR.suave, marginTop: 3 }}>{d}</div>
              </button>
            ))}
          </div>
        </div>
      )}
      {aguardaFazenda && <div style={{ ...s.aviso, marginBottom: 10, background: '#fff1dc', color: '#7a4600' }}>Entregue direto na fazenda{p.fazenda_informado_por ? `, informado por ${p.fazenda_informado_por}` : ''}{p.fazenda_informado_em ? ` em ${fmtData(p.fazenda_informado_em)}` : ''}.{p.fazenda_obs ? ` “${p.fazenda_obs}”` : ''}</div>}
      {pedirConfirmacao ? (
        <>
          <table style={s.tabela}>
            <thead><tr><th style={s.th}>Item</th><th style={{ ...s.th, textAlign: 'right' }}>A receber</th></tr></thead>
            <tbody>{p.saldos.filter((x) => x.a_receber > 0).map((x) => <tr key={x.ordem}><td style={tdM}><b>{x.descricao}</b><ObsItem t={x.observacao} /></td><td style={{ ...tdM, ...s.num }}>{n2(x.a_receber)} {x.unidade}</td></tr>)}</tbody>
          </table>
          {erro && <div style={{ ...s.erro, marginTop: 10 }}>{erro}</div>}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 14 }}>
            <label style={rotulo}>Quem confirma na fazenda
              <select style={entrada} value={confirmador} onChange={(e) => setConfirmador(e.target.value)}>
                <option value="">Escolha alguém do almoxarifado…</option>
                {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
              </select>
            </label>
            <label style={rotulo}>Observação<input style={entrada} value={obs} placeholder="opcional (ex.: entregue na sede, NF 1234)" onChange={(e) => setObs(e.target.value)} /></label>
          </div>
          <div style={{ ...s.aviso, marginTop: 10 }}>A pessoa recebe um alerta (e-mail e sino do portal), confere item a item e confirma. O que chegar lá já conta como entregue no destino.</div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
            <button type="button" style={s.botaoSec} onClick={aoFechar}>Cancelar</button>
            <button type="button" style={s.botao} disabled={salvando} onClick={salvar}>{salvando ? 'Enviando…' : 'Enviar para confirmação na fazenda'}</button>
          </div>
        </>
      ) : (<>
      <div style={{ ...s.aviso, marginBottom: 10 }}>{aguardaFazenda
        ? 'Entregue na fazenda: quem recebeu confirma aqui o que chegou de cada item. Veio só uma parte? Lance o que veio: o restante fica “a receber”. Se algo veio diferente, escolha a divergência e descreva.'
        : 'Informe o que chegou de cada item. Recebeu só uma parte? Lance o que veio: o restante fica “a receber”. Se algo veio diferente, escolha a divergência e descreva.'}</div>
      {erro && <div style={s.erro}>{erro}</div>}
      <table style={s.tabela}>
        <thead><tr>
          <th style={s.th}>Item</th><th style={{ ...s.th, textAlign: 'right' }}>Pedido</th><th style={{ ...s.th, textAlign: 'right' }}>Já recebido</th>
          <th style={{ ...s.th, textAlign: 'right' }}>A receber</th><th style={s.th}>Recebido agora</th><th style={s.th}>Conferência</th><th style={s.th}>Observação</th>
        </tr></thead>
        <tbody>
          {p.saldos.map((x, i) => {
            const l = linhas[i];
            return (
              <tr key={x.ordem} style={{ opacity: x.a_receber <= 0 && l.divergencia === 'ok' && !l.quantidade ? 0.55 : 1 }}>
                <td style={tdM}><b>{x.descricao}</b><ObsItem t={x.observacao} /></td>
                <td style={{ ...tdM, ...s.num }}>{n2(x.pedida)} {x.unidade}</td>
                <td style={{ ...tdM, ...s.num, color: COR.suave }}>{n2(x.recebida)}</td>
                <td style={{ ...tdM, ...s.num, fontWeight: 700 }}>{n2(x.a_receber)}</td>
                <td style={tdM}><input aria-label={`Recebido ${x.descricao}`} style={{ ...entrada, width: 100, textAlign: 'right' }} inputMode="decimal" value={l.quantidade} onChange={(e) => muda(i, 'quantidade', e.target.value)} /></td>
                <td style={tdM}>
                  <select aria-label={`Conferência ${x.descricao}`} style={{ ...entrada, width: 130, color: DIV_COR[l.divergencia] || COR.texto }} value={l.divergencia} onChange={(e) => muda(i, 'divergencia', e.target.value)}>
                    {Object.entries(divergencias).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </td>
                <td style={tdM}><input style={{ ...entrada, width: '100%', minWidth: 160, borderColor: l.divergencia !== 'ok' && !l.observacao ? COR.vermelho : COR.borda }}
                  placeholder={l.divergencia !== 'ok' ? 'descreva a divergência' : ''} value={l.observacao} onChange={(e) => muda(i, 'observacao', e.target.value)} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div style={{ display: 'grid', gridTemplateColumns: '180px 1fr 1fr', gap: 12, marginTop: 14 }}>
        <label style={rotulo}>Nº da nota fiscal<input style={entrada} value={nota} placeholder="opcional" onChange={(e) => setNota(e.target.value)} /></label>
        <label style={rotulo}>Observação<input style={entrada} value={obs} onChange={(e) => setObs(e.target.value)} /></label>
        <label style={rotulo}>Foto / canhoto (opcional)<input type="file" accept="image/*,application/pdf" style={{ ...entrada, paddingTop: 8 }} onChange={(e) => setArquivo(e.target.files[0] || null)} /></label>
      </div>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
        <button type="button" style={s.botaoSec} onClick={() => setLinhas((ls) => ls.map((l) => ({ ...l, quantidade: '' })))}>Zerar quantidades</button>
        <button type="button" style={s.botaoSec} onClick={aoFechar}>Cancelar</button>
        <button type="button" style={s.botao} disabled={salvando} onClick={salvar}>{salvando ? 'Salvando…' : p.direto ? 'Dar ciência do recebimento' : local === 'fazenda' ? 'Confirmar recebimento na fazenda' : 'Confirmar recebimento no CD'}</button>
      </div>
      </>)}
    </Janela>
  );
}

/** Romaneio: escolhe itens do CD de uma solicitação e envia ao destino. */
function JanelaRomaneio({ grupo, usuarios = [], aoFechar, aoSalvar }) {
  const itens = grupo.pedidos.flatMap((p) => p.saldos.filter((x) => x.no_almox > 0).map((x) => ({ p, x })));
  const [qtd, setQtd] = useState(() => itens.map(({ x }) => paraCampo(x.no_almox)));
  // destinatário: alguém do almoxarifado (é quem confirma a chegada); "outro" = alguém sem usuário, só o nome
  const [f, setF] = useState(() => ({ motorista: '', veiculo: '', observacao: '', destinatario_id: usuarios.length === 1 ? usuarios[0].id : '', destinatario: '' }));
  const [outro, setOutro] = useState(false);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const salvar = async () => {
    setErro(''); setSalvando(true);
    try {
      const dest = outro ? { destinatario_id: null, destinatario: f.destinatario } : { destinatario_id: f.destinatario_id || null, destinatario: null };
      const r = await postar('/envios', { ...(grupo.direto ? { pedido_id: grupo.pedidos[0].id } : { solicitacao_id: grupo.solicitacao_id }), ...f, ...dest, itens: itens.map(({ p, x }, i) => ({ pedido_id: p.id, ordem: x.ordem, quantidade: qtd[i] })) });
      aoSalvar(r);
    } catch (x) { setErro(x.message); setSalvando(false); }
  };
  return (
    <Janela titulo={`Romaneio de envio · ${grupo.direto ? `${grupo.pedidos[0].codigo} (pedido direto)` : grupo.solicitacao}`} subtitulo={`Do CD para: ${grupo.destino}`} largura={860} aoFechar={aoFechar}>
      <ObsSolicitacao t={grupo.pedidos[0]?.sol_observacao} apr={grupo.pedidos[0]?.sol_aprovacao_obs} aprNome={grupo.pedidos[0]?.sol_aprovador} />
      {erro && <div style={s.erro}>{erro}</div>}
      <table style={s.tabela}>
        <thead><tr><th style={s.th}>Item</th><th style={s.th}>Pedido</th><th style={{ ...s.th, textAlign: 'right' }}>No CD</th><th style={s.th}>Enviar</th></tr></thead>
        <tbody>
          {itens.map(({ p, x }, i) => (
            <tr key={`${p.id}-${x.ordem}`}>
              <td style={tdM}><b>{x.descricao}</b><ObsItem t={x.observacao} /></td>
              <td style={{ ...tdM, color: COR.suave }}>{p.codigo} · {p.fornecedor}</td>
              <td style={{ ...tdM, ...s.num }}>{n2(x.no_almox)} {x.unidade}</td>
              <td style={tdM}><input aria-label={`Enviar ${x.descricao}`} style={{ ...entrada, width: 100, textAlign: 'right' }} inputMode="decimal" value={qtd[i]}
                onChange={(e) => setQtd((q) => q.map((v, j) => (j === i ? e.target.value : v)))} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 14 }}>
        <label style={{ ...rotulo, gridColumn: '1 / -1' }}>Destinatário (quem recebe no destino)
          <div style={{ display: 'flex', gap: 8 }}>
            {outro
              ? <input style={{ ...entrada, flex: 1 }} autoFocus placeholder="nome de quem vai receber" value={f.destinatario} onChange={(e) => setF({ ...f, destinatario: e.target.value })} />
              : <select style={{ ...entrada, flex: 1 }} value={f.destinatario_id} onChange={(e) => setF({ ...f, destinatario_id: e.target.value })}>
                  <option value="">Escolha alguém do almoxarifado…</option>
                  {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
                </select>}
            <button type="button" style={{ ...botaoPeq, whiteSpace: 'nowrap' }} onClick={() => setOutro((o) => !o)}>{outro ? 'Escolher usuário do portal' : 'Não usa o portal'}</button>
          </div>
          <span style={{ fontSize: 12, color: COR.suave, fontWeight: 400 }}>{outro ? 'Sai no romaneio impresso; sem alerta, porque não é usuário do portal.' : 'Do almoxarifado: recebe um alerta (e-mail e sino do portal) e confirma a chegada.'}</span>
        </label>
        <label style={rotulo}>Motorista<input style={entrada} value={f.motorista} onChange={(e) => setF({ ...f, motorista: e.target.value })} /></label>
        <label style={rotulo}>Veículo / placa<input style={entrada} value={f.veiculo} onChange={(e) => setF({ ...f, veiculo: e.target.value })} /></label>
        <label style={{ ...rotulo, gridColumn: '1 / -1' }}>Observação<input style={entrada} value={f.observacao} onChange={(e) => setF({ ...f, observacao: e.target.value })} /></label>
      </div>
      <div style={{ ...s.aviso, marginTop: 10 }}>Quer mandar só uma parte? Ajuste a quantidade (0 = não vai neste romaneio). O restante continua no CD.</div>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
        <button type="button" style={s.botaoSec} onClick={aoFechar}>Cancelar</button>
        <button type="button" style={s.botao} disabled={salvando} onClick={salvar}>{salvando ? 'Gerando…' : 'Gerar romaneio e enviar'}</button>
      </div>
    </Janela>
  );
}

/** Conferência na chegada ao destino: por item, o que chegou, a divergência e a observação. */
function JanelaChegada({ e, aoFechar, aoSalvar }) {
  const itens = e.itens || [];
  const [linhas, setLinhas] = useState(() => itens.map((i) => ({ linha: i.linha, quantidade: paraCampo(i.quantidade), divergencia: 'ok', observacao: '' })));
  const [obs, setObs] = useState('');
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const muda = (k, campo, v) => setLinhas((ls) => ls.map((l, j) => (j === k ? { ...l, [campo]: v } : l)));
  const salvar = async () => {
    setErro(''); setSalvando(true);
    try { await postar(`/envios/${e.id}/chegada`, { itens: linhas, observacao: obs }); aoSalvar(); } catch (x) { setErro(x.message); setSalvando(false); }
  };
  const num = (v) => Number(String(v).replace(/\./g, '').replace(',', '.'));
  return (
    <Janela titulo={`Conferir chegada · ${e.codigo}`} subtitulo={`Destino: ${e.destino}${e.destinatario ? ` · para ${e.destinatario}` : ''}${e.motorista ? ` · motorista ${e.motorista}` : ''} · saída ${fmtHora(e.enviado_em)}`} largura={940} aoFechar={aoFechar}>
      <div style={{ ...s.aviso, marginBottom: 10 }}>Confira o que chegou. Chegou menos (ou avariado)? Ajuste a quantidade, marque a divergência e descreva: fica registrado no romaneio e no histórico.</div>
      {erro && <div style={s.erro}>{erro}</div>}
      <table style={s.tabela}>
        <thead><tr>
          <th style={s.th}>Item</th><th style={{ ...s.th, textAlign: 'right' }}>Enviado</th><th style={s.th}>Chegou</th><th style={s.th}>Conferência</th><th style={s.th}>Observação</th>
        </tr></thead>
        <tbody>
          {itens.map((i, k) => {
            const l = linhas[k];
            const menos = num(l.quantidade) < Number(i.quantidade) - 0.0001;
            return (
              <tr key={i.linha}>
                <td style={tdM}><b>{i.descricao}</b><ObsItem t={i.item_obs} /></td>
                <td style={{ ...tdM, ...s.num }}>{n2(i.quantidade)} {i.unidade}</td>
                <td style={tdM}><input aria-label={`Chegou ${i.descricao}`} style={{ ...entrada, width: 100, textAlign: 'right', borderColor: menos && l.divergencia === 'ok' ? COR.vermelho : COR.borda }}
                  inputMode="decimal" value={l.quantidade} onChange={(ev) => muda(k, 'quantidade', ev.target.value)} /></td>
                <td style={tdM}>
                  <select aria-label={`Conferência ${i.descricao}`} style={{ ...entrada, width: 130, color: DIV_COR[l.divergencia] || COR.texto }} value={l.divergencia} onChange={(ev) => muda(k, 'divergencia', ev.target.value)}>
                    {Object.entries(DIV_NOME).map(([kk, v]) => <option key={kk} value={kk}>{v}</option>)}
                  </select>
                </td>
                <td style={tdM}><input style={{ ...entrada, width: '100%', minWidth: 180, borderColor: l.divergencia !== 'ok' && !l.observacao ? COR.vermelho : COR.borda }}
                  placeholder={l.divergencia !== 'ok' ? 'descreva a divergência' : 'opcional'} value={l.observacao} onChange={(ev) => muda(k, 'observacao', ev.target.value)} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <label style={{ ...rotulo, marginTop: 14 }}>Observação geral<input style={entrada} value={obs} placeholder="opcional" onChange={(ev) => setObs(ev.target.value)} /></label>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
        <button type="button" style={s.botaoSec} onClick={aoFechar}>Cancelar</button>
        <button type="button" style={s.botao} disabled={salvando} onClick={salvar}>{salvando ? 'Salvando…' : 'Confirmar chegada'}</button>
      </div>
    </Janela>
  );
}

/**
 * Separa o nome do produto dos códigos de peça que vêm no fim da descrição da SSCrop
 * ("FLANGE REDONDO 3 FUROS 87758678 51663692 338335A1 8" → nome "FLANGE REDONDO 3 FUROS", códigos "87758678 51663692 338335A1 8").
 * Código: tem / ou 5+ dígitos e é quase só número; medidas como "5MM", "12.9" e "8MMX18MM" ficam no nome.
 */
const ehCodigo = (x) => { const d = (x.match(/\d/g) || []).length; if (x.includes('.')) return false; return /\d.*[/]|[/].*\d/.test(x) || (d >= 5 && d / x.replace(/[^\w]/g, '').length >= 0.6); };
export function separarCodigos(descricao) {
  const ps = String(descricao || '').trim().split(/\s+/);
  let i = ps.length;
  while (i > 1) {
    const x = ps[i - 1];
    if (ehCodigo(x) || (/^\d{1,2}$/.test(x) && i === ps.length && ps.length > 2 && ehCodigo(ps[i - 2]))) i -= 1; else break;
  }
  const nome = ps.slice(0, i).join(' ').replace(/[\s,;-]+$/, '');
  return i < ps.length && nome ? { nome, codigos: ps.slice(i).join(' ') } : { nome: String(descricao || ''), codigos: '' };
}

/** Itens de um romaneio, com o conferido na chegada (quando houver). */
/** colunas: itens lado a lado (cartão do romaneio); acima de `limite` itens, mostra os primeiros e um botão para abrir o resto. */
export function ItensEnvio({ e, colunas = false, limite = 0 }) {
  const [todos, setTodos] = useState(false);
  const itens = e.itens || [];
  const vistos = limite && !todos ? itens.slice(0, limite) : itens;
  const linhas = vistos.map((i) => {
    const conf = i.quantidade_recebida != null;
    const div = conf && i.divergencia && i.divergencia !== 'ok';
    if (colunas) {
      // cartão do romaneio: quantidade numa pílula, o nome do produto e, embaixo, os códigos de peça em cinza
      const { nome, codigos } = separarCodigos(i.descricao);
      return (
        <div key={i.linha} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '6px 0', borderBottom: `1px solid ${COR.linha}` }}>
          <span style={{ flex: 'none', minWidth: 62, textAlign: 'center', background: COR.fundo, borderRadius: 999, padding: '2px 8px', fontSize: 12.5, fontWeight: 800, whiteSpace: 'nowrap' }}>
            {n2(i.quantidade)} <span style={{ fontWeight: 600, color: COR.suave }}>{String(i.unidade || '').toLowerCase()}</span>
          </span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 600, lineHeight: 1.3 }}>{nome}</div>
            {codigos && <div style={{ fontSize: 11.5, color: COR.suave, letterSpacing: '0.02em', marginTop: 1 }}>{codigos}</div>}
            {conf && !div && <div style={{ fontSize: 12, color: COR.verdeForte }}>chegou ✓</div>}
            {div && <div style={{ fontSize: 12, color: DIV_COR[i.divergencia], fontWeight: 700 }}>chegou {n2(i.quantidade_recebida)} · {DIV_NOME[i.divergencia]}{i.obs_chegada ? `: ${i.obs_chegada}` : ''}</div>}
          </div>
        </div>
      );
    }
    return (
      <div key={i.linha} style={{ fontSize: 13, lineHeight: 1.35, ...(colunas ? { display: 'flex', gap: 8 } : {}) }}>
        <b style={{ whiteSpace: 'nowrap', ...(colunas ? { minWidth: 58, textAlign: 'right' } : {}) }}>{n2(i.quantidade)} {i.unidade}</b>{colunas ? null : ' · '}
        <span>{i.descricao}
          {conf && !div && <span style={{ color: COR.verdeForte }}> · chegou ✓</span>}
          {div && <span style={{ color: DIV_COR[i.divergencia], fontWeight: 700 }}> · chegou {n2(i.quantidade_recebida)} · {DIV_NOME[i.divergencia]}{i.obs_chegada ? `: ${i.obs_chegada}` : ''}</span>}
        </span>
      </div>
    );
  });
  return (
    <>
      {colunas ? <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '0 28px' }}>{linhas}</div> : linhas}
      {limite > 0 && itens.length > limite && (
        <button type="button" onClick={() => setTodos((v) => !v)} style={{ border: 'none', background: 'none', padding: '6px 0 0', color: '#2853a8', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', fontSize: 13 }}>
          {todos ? 'Mostrar menos' : `Ver os outros ${itens.length - limite} itens`}
        </button>
      )}
    </>
  );
}

/** Ações de um romaneio: imprimir, conferir chegada, cancelar. */
export function AcoesEnvio({ e, eu, solicitanteId, aoMudar, setErro }) {
  // perfil: confirmar chegada (editar) e cancelar romaneio (excluir) em Recebimento e envio
  const almox = temPerm(eu, 'recebimento.editar'); // confirmar a chegada no destino: o almoxarifado
  const podeCancelar = temPerm(eu, 'recebimento.excluir');
  const [conferir, setConferir] = useState(false);
  const chegada = () => setConferir(true);
  const cancelar = async () => {
    const motivo = perguntar(`Cancelar o romaneio ${e.codigo}? Os itens voltam para o CD.\nMotivo:`, true);
    if (!motivo) return;
    try { await postar(`/envios/${e.id}/cancelar`, { motivo }); aoMudar(); } catch (x) { setErro(x.message); }
  };
  return (
    <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', whiteSpace: 'nowrap' }}>
      <a style={{ ...botaoPeq, textDecoration: 'none' }} target="_blank" rel="noreferrer" href={urlSup(`/envios/${e.id}/romaneio`)}>Imprimir</a>
      {e.status === 'em_transito' && almox && <button type="button" style={botaoPeqVerde} onClick={chegada}>Conferir chegada</button>}
      {e.status === 'em_transito' && podeCancelar && <button type="button" style={{ ...botaoPeq, ...botaoPerigo, padding: '6px 12px', fontSize: 13 }} onClick={cancelar}>Cancelar</button>}
      {conferir && <div style={{ textAlign: 'left', whiteSpace: 'normal' }}><JanelaChegada e={e} aoFechar={() => setConferir(false)} aoSalvar={() => { setConferir(false); aoMudar(); }} /></div>}
    </div>
  );
}

/** Lista de recebimentos de um pedido (conferências feitas). */
export function Recebimentos({ p, divergencias = DIV_NOME }) {
  if (!p.recebimentos.length) return null;
  const desc = (ordem) => p.saldos.find((x) => x.ordem === ordem)?.descricao || `item ${ordem}`;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
      {p.recebimentos.map((r) => (
        <div key={r.id} style={{ fontSize: 12.5, color: COR.suave }}>
          <b style={{ color: COR.texto }}>{r.codigo}</b> · {fmtHora(r.recebido_em)} · {r.recebedor}{r.nota_numero ? ` · NF ${r.nota_numero}` : ''} · {r.itens.filter((i) => Number(i.quantidade) > 0).length} item(ns)
          {r.itens.filter((i) => i.divergencia !== 'ok').map((i) => (
            <span key={i.ordem} style={{ color: DIV_COR[i.divergencia], fontWeight: 700 }}> · {divergencias?.[i.divergencia] || i.divergencia}: {desc(i.ordem)} ({i.observacao})</span>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Tabela de saldos de um pedido (pedido, recebido, no CD, em trânsito, entregue). */
export function TabelaSaldos({ p }) {
  const th = { ...s.th, textAlign: 'right' };
  return (
    <table style={s.tabela}>
      <thead><tr><th style={s.th}>Item</th><th style={th}>Pedido</th><th style={th}>Recebido</th><th style={th}>A receber</th>
        {!p.no_destino && <><th style={th}>No CD</th><th style={th}>Em trânsito</th></>}<th style={th}>Entregue</th></tr></thead>
      <tbody>
        {p.saldos.map((x) => (
          <tr key={x.ordem}>
            <td style={s.td}>{x.descricao}<ObsItem t={x.observacao} /></td>
            <td style={{ ...s.td, ...s.num }}>{n2(x.pedida)} {x.unidade}</td>
            <td style={{ ...s.td, ...s.num }}>{n2(x.recebida)}</td>
            <td style={{ ...s.td, ...s.num, color: x.a_receber > 0 ? '#9a5800' : COR.suave, fontWeight: x.a_receber > 0 ? 700 : 400 }}>{n2(x.a_receber)}</td>
            {!p.no_destino && <><td style={{ ...s.td, ...s.num, color: x.no_almox > 0 ? '#2853a8' : COR.suave }}>{n2(x.no_almox)}</td>
              <td style={{ ...s.td, ...s.num, color: x.em_transito > 0 ? '#6b3fa0' : COR.suave }}>{n2(x.em_transito)}</td></>}
            <td style={{ ...s.td, ...s.num, color: x.entregue > 0 ? COR.verdeForte : COR.suave, fontWeight: 700 }}>{n2(x.entregue)}
              {Math.abs(x.dif_chegada || 0) > 0.00001 && <div style={{ fontSize: 11.5, color: COR.vermelho, fontWeight: 700 }}>{x.dif_chegada > 0 ? `faltou ${n2(x.dif_chegada)} na chegada` : `sobrou ${n2(-x.dif_chegada)}`}</div>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const pct = (p) => { const t = soma(p.saldos, 'pedida'); return t ? Math.min(100, (soma(p.saldos, 'recebida') / t) * 100) : 0; };

export default function Logistica({ eu, cadastros, aoAbrir, aoMudar }) {
  const [direto, setDireto] = useState(null); // pedido direto aberto (a tela do pedido lançado)
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  // a lista de todos os pedidos (etapa, NF) fica na Lista geral › Pedidos; aqui, o fluxo físico
  const [aba, setAba] = useState('receber');
  const [busca, setBusca] = useState('');
  const [conferir, setConferir] = useState(null);
  const [romaneio, setRomaneio] = useState(null);
  const [aviso, setAviso] = useState(null);
  // perfil: dar entrada no recebimento e gerar romaneio (Recebimento no CD e envio · Incluir)
  const almox = temPerm(eu, 'recebimento.incluir');
  // recebimento (no CD) e chegada (no destino): o almoxarifado, também no pedido direto
  const podeReceber = (p) => podeReceberPedido(eu, p);
  const [msg, setMsg] = useState('');
  const desfazerFazenda = async (p) => {
    if (!window.confirm(`Desfazer a entrega na fazenda do pedido ${p.codigo}? Ele volta a aguardar o recebimento.`)) return;
    try { await postar(`/pedidos/${p.id}/entrega-fazenda/desfazer`, {}); mudou(); } catch (x) { setErro(x.message); }
  };

  const carregar = () => sup('/logistica').then(setDados).catch((e) => setErro(e.message));
  useEffect(() => { carregar(); }, []);
  const mudou = () => { carregar(); if (aoMudar) aoMudar(); };

  const t = busca.trim().toLowerCase();
  const casa = (...campos) => !t || campos.join(' ').toLowerCase().includes(t);
  const pedidos = dados?.pedidos || [];
  const pedDe = useMemo(() => Object.fromEntries(pedidos.map((p) => [p.id, p])), [dados]);
  const solDe = useMemo(() => Object.fromEntries(pedidos.map((p) => [p.solicitacao_id, p])), [dados]);

  const aReceber = pedidos.filter((p) => temSaldo(p, 'a_receber'));
  // no CD aguardando envio, agrupado por solicitação (um romaneio leva o que for da mesma solicitação); pedido direto: um romaneio por pedido
  const grupos = useMemo(() => {
    const g = {};
    pedidos.filter((p) => !p.no_destino && temSaldo(p, 'no_almox')).forEach((p) => {
      const k = p.direto ? `pd-${p.id}` : p.solicitacao_id;
      g[k] = g[k] || { chave: k, direto: p.direto, solicitacao_id: p.direto ? null : p.solicitacao_id, solicitacao: p.solicitacao, destino: p.destino,
        solicitante: p.direto ? p.responsavel : p.solicitante, prioridade: p.prioridade, pedidos: [] };
      g[k].pedidos.push(p);
    });
    return Object.values(g);
  }, [dados]);
  const envios = dados?.envios || [];
  const transito = envios.filter((e) => e.status === 'em_transito');
  const entregues = envios.filter((e) => e.status === 'entregue');
  // pedidos diretos que já foram recebidos na fazenda (antes de o direto passar pelo CD e romaneio)
  const diretosRecebidos = pedidos.filter((p) => p.direto && p.recebimentos.some((r) => Number(r.no_destino)));
  const nDiverg = pedidos.reduce((n, p) => n + p.recebimentos.reduce((m, r) => m + r.itens.filter((i) => i.divergencia !== 'ok').length, 0), 0)
    + (dados?.envios || []).reduce((n, e) => n + (e.itens || []).filter((i) => i.divergencia && i.divergencia !== 'ok').length, 0);

  const abas = [['receber', `A receber${dados ? ` (${aReceber.length})` : ''}`], ['almox', `No CD${dados ? ` (${grupos.length})` : ''}`],
    ['transito', `Em trânsito${dados ? ` (${transito.length})` : ''}`], ['entregues', 'Entregues']];
  const seletor = (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
      {abas.map(([k, v]) => <button key={k} type="button" style={estiloAba(aba === k)} onClick={() => setAba(k)}>{v}</button>)}
    </div>
  );
  if (!dados) return <>{seletor}<Painel>{erro ? <div style={s.erro}>{erro}</div> : 'Carregando…'}</Painel></>;

  const linkDireto = (p) => <button type="button" title="Abrir o pedido direto" onClick={() => setDireto(p.id)} style={{ border: 'none', background: 'none', padding: 0, color: '#2853a8', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', fontSize: 'inherit', textDecoration: 'underline' }}>{p.codigo}</button>;
  const linkSol = (id, cod) => <button type="button" onClick={() => aoAbrir(id)} style={{ border: 'none', background: 'none', padding: 0, color: '#2853a8', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', fontSize: 'inherit' }}>{cod}</button>;
  /** Um romaneio por cartão: cabeçalho (nº, situação, destino, ações), pedido e transporte, e os itens em colunas. */
  const cartaoEnvio = (e) => {
    const p = solDe[e.solicitacao_id];
    const peds = [...new Set((e.itens || []).map((i) => i.pedido_id))].map((id) => pedDe[id]).filter(Boolean);
    const dias = diasDesde(e.enviado_em);
    const entregue = e.status === 'entregue';
    const destino = String(e.destino || '').replace(/^Pedido direto · /, '');
    const n = (e.itens || []).length;
    return (
      <div key={e.id} style={{ border: `1px solid ${COR.borda}`, borderRadius: 12, overflow: 'hidden' }}>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', padding: '12px 16px', background: '#f8faf8', borderBottom: `1px solid ${COR.borda}` }}>
          <b style={{ fontSize: 16, whiteSpace: 'nowrap' }}>{e.codigo}</b>
          {entregue ? <Etiqueta texto={`Entregue ${fmtHora(e.entregue_em)}`} cor={COR.verdeForte} fundo={COR.verdeClaro} />
            : <Etiqueta texto={`Em trânsito · ${dias === 0 ? 'saiu hoje' : `há ${dias} dia(s)`}`} cor={dias > 2 ? '#9a5800' : '#6b3fa0'} fundo={dias > 2 ? '#fff1dc' : '#f1e8fb'} />}
          <div style={{ flex: '1 1 320px', minWidth: 0 }}>
            <div style={{ fontWeight: 700 }}>→ {destino || '–'}</div>
            {e.destinatario && <div style={{ fontSize: 12.5, color: COR.suave }}>{entregue ? 'recebeu' : 'para'} <b style={{ color: COR.texto }}>{entregue ? (e.recebedor || e.destinatario) : e.destinatario}</b>
              {entregue && e.obs_chegada ? <> · “{e.obs_chegada}”</> : null}</div>}
          </div>
          <AcoesEnvio e={e} eu={eu} solicitanteId={p?.solicitante_id} aoMudar={mudou} setErro={setErro} />
        </div>
        <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', padding: '10px 16px 0', fontSize: 13 }}>
          <div>
            {peds.map((pp) => <span key={pp.id} style={{ marginRight: 12 }}><b>{pp.codigo}</b> <span style={{ color: COR.suave }}>{pp.fornecedor}</span></span>)}
            <span style={{ color: COR.suave }}>{p && e.solicitacao_id ? <>· sol. {linkSol(e.solicitacao_id, p.solicitacao)}</> : !e.solicitacao_id ? <Etiqueta texto="Pedido direto" cor="#6b3fa0" fundo="#f1e8fb" /> : null}</span>
          </div>
          <div style={{ color: COR.suave }}>🚚 <b style={{ color: COR.texto }}>{e.motorista || '–'}</b>{e.veiculo ? ` · ${e.veiculo}` : ''} · saída {fmtHora(e.enviado_em)}{e.expedidor ? ` por ${e.expedidor}` : ''}</div>
        </div>
        <div style={{ padding: '10px 16px 14px' }}>
          <div style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', color: COR.suave, marginBottom: 6 }}>{n} {n === 1 ? 'item' : 'itens'}</div>
          <ItensEnvio e={e} colunas limite={8} />
        </div>
      </div>
    );
  };

  return (
    <>
      {seletor}
      <div style={s.cartoes}>
        <Kpi rotulo="Pedidos a receber" valor={aReceber.length} icone="caminhao" nota={`${aReceber.filter((p) => soma(p.saldos, 'recebida') > 0).length} recebido(s) em parte`} />
        <Kpi rotulo="No CD, a enviar" valor={grupos.length} icone="balanca" nota={grupos.length ? 'prontos para romaneio' : 'nada parado'} />
        <Kpi rotulo="Romaneios em trânsito" valor={transito.length} icone="relogio" nota={`${transito.filter((e) => diasDesde(e.enviado_em) > 2).length} há mais de 2 dias`} corNota="#9a5800" />
        <Kpi rotulo="Divergências (CD e chegada)" valor={nDiverg} icone="sino" nota="falta, avaria, item errado ou sobra" corNota={nDiverg ? COR.vermelho : undefined} />
      </div>
      <Painel titulo="Recebimento e envio" subtitulo="O pedido aprovado (também o pedido direto) chega no CD, onde o almoxarifado confere item a item; de lá segue ao destino num romaneio de saída, e o almoxarifado confirma a chegada."
        acoes={(
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input style={{ ...entrada, width: 220 }} placeholder="Procurar nº, fornecedor, destino" value={busca} onChange={(e) => setBusca(e.target.value)} />
          </div>
        )}>
        {erro && <div style={s.erro}>{erro}</div>}
        {msg && <div style={{ background: COR.verdeClaro, color: COR.verdeForte, borderRadius: 10, padding: '10px 14px', marginBottom: 12, display: 'flex', gap: 12, alignItems: 'center' }}><b>{msg}</b><button type="button" style={{ ...botaoPeq, marginLeft: 'auto' }} onClick={() => setMsg('')}>×</button></div>}
        {aviso && (
          <div style={{ background: COR.verdeClaro, color: COR.verdeForte, borderRadius: 10, padding: '10px 14px', marginBottom: 12, display: 'flex', gap: 12, alignItems: 'center' }}>
            <div><b>Romaneio {aviso.codigo} gerado: os itens estão em trânsito.</b>
              {aviso.alerta && <div style={{ fontSize: 13, color: aviso.alerta.ok ? COR.verdeForte : '#9a5800' }}>{aviso.alerta.ok ? `Alerta enviado por e-mail para ${aviso.alerta.para}.` : `O e-mail de alerta para ${aviso.alerta.para} não saiu${aviso.alerta.erro === 'sem e-mail' ? ' (usuário sem e-mail)' : ''}; o aviso fica no sino do portal.`}</div>}
            </div>
            <a style={{ ...botaoPeq, textDecoration: 'none' }} target="_blank" rel="noreferrer" href={urlSup(`/envios/${aviso.id}/romaneio`)}>Imprimir romaneio</a>
            <button type="button" style={{ ...botaoPeq, marginLeft: 'auto' }} onClick={() => setAviso(null)}>×</button>
          </div>
        )}
        {!almox && <div style={{ ...s.aviso, marginBottom: 10 }}>Quem recebe no CD e monta o romaneio tem "Recebimento no CD e envio"; quem confirma na fazenda tem "Recebimento na fazenda". Você pode acompanhar.</div>}

        {aba === 'receber' && (aReceber.filter((p) => casa(p.codigo, p.solicitacao, p.fornecedor, p.destino)).length === 0
          ? <div style={{ ...s.aviso, padding: 20, textAlign: 'center' }}>Nenhum pedido aguardando recebimento.</div>
          : (
            <table style={s.tabela}>
              <thead><tr><th style={s.th}>Pedido</th><th style={s.th}>Fornecedor</th><th style={s.th}>Destino</th><th style={s.th}>Previsão</th><th style={s.th}>Recebido</th><th style={s.th} /></tr></thead>
              <tbody>
                {aReceber.filter((p) => casa(p.codigo, p.solicitacao, p.fornecedor, p.destino)).map((p) => {
                  const prev = p.aprovado_em && p.prazo_entrega_dias != null ? new Date(new Date(p.aprovado_em).getTime() + Number(p.prazo_entrega_dias) * 86400000) : null;
                  const atrasado = prev && prev < new Date();
                  return (
                    <tr key={p.id}>
                      <td style={tdM}>{p.direto ? linkDireto(p) : <b>{p.codigo}</b>}{p.direto
                        ? <div style={{ fontSize: 12, color: COR.suave }}><Etiqueta texto="Pedido direto" cor="#6b3fa0" fundo="#f1e8fb" />{p.responsavel && <div>comprou: {p.responsavel}</div>}</div>
                        : <div style={{ fontSize: 12, color: COR.suave }}>{linkSol(p.solicitacao_id, p.solicitacao)} · {p.solicitante}</div>}</td>
                      <td style={tdM}>{p.fornecedor}{p.nota_numero && <div style={{ fontSize: 12, color: COR.suave }}>NF {p.nota_numero}</div>}</td>
                      <td style={tdM}>{p.destino}{p.fazenda_confirmador_id && <div style={{ marginTop: 4 }}><Etiqueta texto="Entregue na fazenda" cor="#9a5800" fundo="#fff1dc" /><div style={{ fontSize: 12, color: COR.suave }}>aguardando a confirmação de <b style={{ color: COR.texto }}>{p.fazenda_confirmador}</b></div></div>}</td>
                      <td style={{ ...tdM, color: atrasado ? COR.vermelho : COR.texto, fontWeight: atrasado ? 700 : 400 }}>{prev ? fmtData(prev.toISOString()) : '–'}{atrasado ? ' · atrasado' : ''}</td>
                      <td style={{ ...tdM, minWidth: 180 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><BarraAndamento pct={pct(p)} largura={100} /><span style={{ fontSize: 12.5 }}>{fmtNum(pct(p), 0)}%</span></div>
                        <Recebimentos p={p} divergencias={dados.divergencias} />
                      </td>
                      <td style={{ ...tdM, textAlign: 'right' }}>
                        {podeReceber(p) && <button type="button" style={botaoPeqVerde} onClick={() => setConferir(p)}>{rotuloReceber(p)}</button>}
                        {p.fazenda_confirmador_id && almox && <div style={{ marginTop: 6 }}><button type="button" style={botaoPeq} onClick={() => desfazerFazenda(p)}>Desfazer entrega na fazenda</button></div>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ))}

        {aba === 'almox' && (grupos.filter((g) => casa(g.solicitacao, g.destino, ...g.pedidos.map((p) => `${p.codigo} ${p.fornecedor}`))).length === 0
          ? <div style={{ ...s.aviso, padding: 20, textAlign: 'center' }}>Nada no CD aguardando envio.</div>
          : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {grupos.filter((g) => casa(g.solicitacao, g.destino, ...g.pedidos.map((p) => `${p.codigo} ${p.fornecedor}`))).map((g) => (
                <div key={g.chave} style={{ border: `1px solid ${COR.borda}`, borderRadius: 12, padding: '12px 16px' }}>
                  <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
                    <b>{g.direto ? <>{linkDireto(g.pedidos[0])} <Etiqueta texto="Pedido direto" cor="#6b3fa0" fundo="#f1e8fb" /></> : linkSol(g.solicitacao_id, g.solicitacao)}</b>
                    <span>→ <b>{g.destino}</b></span>
                    {g.solicitante && <span style={{ color: COR.suave, fontSize: 13 }}>{g.direto ? 'comprou' : 'pediu'}: {g.solicitante}</span>}
                    {almox && <button type="button" style={{ ...botaoPeqVerde, marginLeft: 'auto' }} onClick={() => setRomaneio(g)}>Gerar romaneio</button>}
                  </div>
                  {g.pedidos.flatMap((p) => p.saldos.filter((x) => x.no_almox > 0).map((x) => (
                    <div key={`${p.id}-${x.ordem}`} style={{ fontSize: 13.5, padding: '3px 0' }}>
                      <b>{n2(x.no_almox)} {x.unidade}</b> · {x.descricao} <span style={{ color: COR.suave }}>({p.codigo} · {p.fornecedor}{x.a_receber > 0 ? ` · faltam ${n2(x.a_receber)} chegar` : ''})</span>
                    </div>
                  )))}
                </div>
              ))}
            </div>
          ))}

        {aba === 'transito' && (transito.filter((e) => casa(e.codigo, e.destino, e.destinatario, e.motorista, solDe[e.solicitacao_id]?.solicitacao, ...(e.itens || []).map((i) => `${pedDe[i.pedido_id]?.codigo} ${pedDe[i.pedido_id]?.fornecedor}`))).length === 0
          ? <div style={{ ...s.aviso, padding: 20, textAlign: 'center' }}>Nenhum romaneio em trânsito.</div>
          : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>{transito.filter((e) => casa(e.codigo, e.destino, e.destinatario, e.motorista, solDe[e.solicitacao_id]?.solicitacao, ...(e.itens || []).map((i) => `${pedDe[i.pedido_id]?.codigo} ${pedDe[i.pedido_id]?.fornecedor}`))).map(cartaoEnvio)}</div>
          ))}

        {aba === 'entregues' && (
          <>
            {entregues.filter((e) => casa(e.codigo, e.destino, e.destinatario, e.motorista, solDe[e.solicitacao_id]?.solicitacao, ...(e.itens || []).map((i) => `${pedDe[i.pedido_id]?.codigo} ${pedDe[i.pedido_id]?.fornecedor}`))).length === 0
              ? <div style={{ ...s.aviso, padding: 12 }}>Nenhum romaneio entregue ainda.</div>
              : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>{entregues.filter((e) => casa(e.codigo, e.destino, e.destinatario, e.motorista, solDe[e.solicitacao_id]?.solicitacao, ...(e.itens || []).map((i) => `${pedDe[i.pedido_id]?.codigo} ${pedDe[i.pedido_id]?.fornecedor}`))).map(cartaoEnvio)}</div>
              )}
            {diretosRecebidos.filter((p) => casa(p.codigo, p.fornecedor, p.destino, p.responsavel)).length > 0 && (
              <>
                <div style={{ fontWeight: 700, margin: '18px 0 6px' }}>Pedidos diretos recebidos na fazenda</div>
                <table style={s.tabela}>
                  <thead><tr><th style={s.th}>Pedido</th><th style={s.th}>Fornecedor</th><th style={s.th}>Destino</th><th style={s.th}>Ciência de quem recebeu</th></tr></thead>
                  <tbody>
                    {diretosRecebidos.filter((p) => casa(p.codigo, p.fornecedor, p.destino, p.responsavel)).map((p) => (
                      <tr key={p.id}>
                        <td style={tdM}>{linkDireto(p)}<div style={{ fontSize: 12, color: COR.suave }}>{p.responsavel ? `comprou: ${p.responsavel}` : ''}</div></td>
                        <td style={tdM}>{p.fornecedor}{p.nota_numero && <div style={{ fontSize: 12, color: COR.suave }}>NF {p.nota_numero}</div>}</td>
                        <td style={tdM}>{p.destino}{temSaldo(p, 'a_receber') && <div style={{ fontSize: 12, color: '#9a5800', fontWeight: 700 }}>recebido em parte</div>}</td>
                        <td style={tdM}><Recebimentos p={p} divergencias={dados.divergencias} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </>
        )}
      </Painel>
      {direto && <JanelaDetalheDireto id={direto} cadastros={cadastros} eu={eu} aoFechar={() => setDireto(null)} aoMudar={mudou} />}
      {conferir && <JanelaRecebimento p={conferir} divergencias={dados.divergencias} usuarios={dados.usuarios} eu={eu} aoFechar={() => setConferir(null)} aoSalvar={(m) => { setConferir(null); setMsg(m || ''); mudou(); }} />}
      {romaneio && <JanelaRomaneio grupo={romaneio} usuarios={dados.usuarios} aoFechar={() => setRomaneio(null)} aoSalvar={(r) => { setRomaneio(null); setAviso(r); setAba('transito'); mudou(); }} />}
    </>
  );
}
