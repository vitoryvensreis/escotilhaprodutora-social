// Gera o valor de PAINEL_SENHA_HASH para o .env.
// Uso: node scripts/hash-senha.ts "sua senha forte"
import { gerarHashSenha } from '../src/util.ts';

const senha = process.argv[2];
if (!senha || senha.length < 12) {
  console.error('Informe uma senha com pelo menos 12 caracteres: node scripts/hash-senha.ts "sua senha"');
  process.exit(1);
}
console.log(gerarHashSenha(senha));
