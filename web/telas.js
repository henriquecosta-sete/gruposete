/**
 * Telas do Portal Grupo Sete, na ordem do menu. Para criar uma tela nova:
 * 1. a tela em web/<tela>/ (use TopoTela, Painel, Kpi e os estilos de web/comum.js e web/ui.jsx);
 * 2. as rotas em server/rotas/<tela>.js, montadas no index.js;
 * 3. uma linha aqui. `permissao`: campo de /api/sscrop/status que libera a tela (sem ele, todos veem).
 */
import Lavouras from './lavouras/Lavouras';
import Contratos from './contratos/Contratos';
import Compras from './compras/Compras';
import Financeiro from './financeiro/Financeiro';
import Auditoria from './auditoria/Auditoria';
import Suprimentos from './suprimentos/Suprimentos';
import Usuarios from './usuarios/Usuarios';

export const TELAS = [
  { id: 'lavouras', titulo: 'Lavouras', componente: Lavouras, permissao: 'pode_ver_tela_lavouras' },
  { id: 'contratos', titulo: 'Contratos', componente: Contratos, permissao: 'pode_ver_contratos' },
  { id: 'compras', titulo: 'Compras', componente: Compras, permissao: 'pode_ver_compras' },
  { id: 'financeiro', titulo: 'Financeiro', componente: Financeiro, permissao: 'pode_ver_financeiro' },
  { id: 'auditoria', titulo: 'Auditoria', componente: Auditoria, permissao: 'pode_ver_auditoria' },
  // login próprio do fluxo de compras (usuários e papéis cadastrados na tela; no site publicado vale para o portal todo)
  { id: 'suprimentos', titulo: 'Suprimentos', componente: Suprimentos, permissao: 'pode_ver_suprimentos' },
  // cadastro de usuários e papéis (as rotas exigem o papel de administrador)
  { id: 'usuarios', titulo: 'Usuários', componente: Usuarios, permissao: 'pode_administrar' },
];
