# Processamento de imagens e publicação no Mac, por uma CLI

As imagens são otimizadas, as cores são calculadas e o site é publicado pelo comando `cartazes`, rodado no Mac da Luma, e não no GitHub Actions nem no Worker. O Worker tem pouca CPU, e o processamento no Actions exigiria levar as Matrizes para outro lugar. Rodar localmente mantém as Matrizes no disco de referência, custa zero e facilita calibrar o resultado. O preço é que o site só se atualiza quando a Luma roda o comando. Como caminhos e tokens vêm da configuração, o mesmo comando pode rodar depois num agendador na nuvem sem ser reescrito.

## Considered Options

- **GitHub Actions:** descartado porque as Matrizes ficariam fora do disco de referência e o resultado seria mais difícil de calibrar.
- **Worker ou Cloudflare Images:** descartados porque o Worker tem 10 ms de CPU e o Cloudflare Images tem 5.000 transformações únicas por mês no plano gratuito.
- **Atualização automática sem a Luma:** adiada. Na v1 a Publicação é feita à mão; o agendamento local com `launchd` fica para depois do lançamento.
