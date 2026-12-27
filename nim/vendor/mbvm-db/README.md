# Vendor: mbvm-db (módulos Nim)

Cópia vendorizada dos módulos Nim do projeto **mbvm-db** do próprio autor,
para o overlay compilar num clone limpo, sem depender de caminho absoluto
na máquina de desenvolvimento.

- Origem: https://github.com/kbelludoo/mbvm-db, branch
  `feature/nim-unified-engine`, commit
  `85fecf210b29580e9652350f09c65314aae2effd` (2026-12-04), pasta `src/`.
  A `main` pública do mbvm-db não contém os módulos Nim; eles vivem nessa
  branch.
- Copiado em: 2026-12-27.
- Arquivos: `csr.nim`, `mbvm8k2.nim`, `slice.nim` (fechamento transitivo
  dos imports de `nim/src/mbvm_poe2_store.nim`; `mbvm8k2` importa `csr`,
  `slice` importa `csr` e `mbvm8k2`).
- Licença: MIT (LICENSE do mbvm-db, Copyright (c) 2026 kbelludoo).
- Como atualizar: recopiar os três arquivos de `src/` da branch/commit
  novo do mbvm-db para esta pasta e atualizar o commit acima. Não editar
  os arquivos aqui dentro; correções vão primeiro no mbvm-db.

O `nim/nim.cfg` aponta `path` para esta pasta com caminho relativo.
