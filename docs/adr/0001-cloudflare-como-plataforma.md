# Cloudflare como plataforma do site e do editor

O site (Astro estático, servido como assets de Workers), o editor (Worker + D1) e as imagens (R2) ficam no Cloudflare, no plano gratuito. Escolhemos em vez do GitHub Pages porque ele não oferece redirecionamento 301 nem cabeçalhos HTTP próprios, que são necessários para links permanentes e para a política de segurança. Escolhemos em vez do Supabase porque o plano gratuito dele pausa após 7 dias de pouca atividade e tem só 1 GB de arquivos. O código continua no GitHub.

## Consequences

- O Worker tem 10 ms de CPU por requisição, então a busca na Base de apoio roda no navegador e o processamento de imagem fica fora do Cloudflare (ADR-0002).
- O bucket público precisa de domínio próprio, porque o `r2.dev` é limitado e serve só para desenvolvimento.
