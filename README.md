# Avatar Webcam

Protótipo local de avatar 2D com Vite, JavaScript, Canvas 2D e MediaPipe Tasks Vision.

## Requisitos

- Node.js 18 ou superior
- Chrome ou Edge atualizado
- Webcam
- Conexão com a internet na primeira execução para baixar os modelos `.task` do MediaPipe (o WASM já vem local em `public/mediapipe/wasm`)

## Executar

```bash
npm install
npm run dev
```

Abra o endereço indicado pelo Vite (normalmente http://localhost:5173) e clique em **Iniciar câmera**.

### Modo OBS (só avatar, fundo transparente)

```bash
npm run dev
```

Abra **http://localhost:5173/obs.html** — a câmera inicia sozinha, sem UI. No OBS use **Browser Source** com essa URL (fundo transparente) ou **Captura de janela**.

Atalho Windows: depois de `npm run build`, dê dois cliques em **`start-obs.bat`** (serve `dist` na porta 4173 e abre `/obs.html`). Deixe a janela do bat aberta enquanto usar.

#### Browser Source + câmera (importante)

O Chromium embutido do OBS **não mostra** o prompt de permissão. Feche o OBS e inicie com flags no atalho:

```text
"C:\Program Files\obs-studio\bin\64bit\obs64.exe" --enable-media-stream --use-fake-ui-for-media-stream
```

(Propriedades do atalho → Destino.) Sem isso, `getUserMedia` fica pendente e o botão de permissão volta após timeout. Alternativa estável: abrir `/obs.html` no Chrome e usar **Captura de janela** no OBS.

Para gerar a versão de produção:

```bash
npm run build
npm run preview
```

## O que está implementado

- Face Landmarker com blendshapes para piscadas, sorriso, abertura da boca e sobrancelhas.
- Pose Landmarker para ombros, cotovelos, pulsos e quadril.
- Avatar desenhado em Canvas com fundo transparente.
- Suavização de posição, espelhamento e visualização de pontos.
- Processamento no navegador; o vídeo não é enviado para um backend.

## Observações

- O acesso à câmera e ao microfone exige `localhost` ou HTTPS.
- A boca usa lip-sync por pitch do microfone enquanto há voz; em silêncio cai no blendshape `jawOpen`. Sorriso (`mouthSmileLeft` / `mouthSmileRight`) é independente.
- O fundo quadriculado é apenas uma indicação visual de transparência. O canvas em si permanece transparente.
- A primeira inicialização pode levar alguns segundos enquanto os modelos são baixados.
- Se a aceleração GPU falhar, o app tenta automaticamente o delegate `CPU`.
- Após `npm install`, o script `postinstall` copia o WASM do pacote `@mediapipe/tasks-vision` para `public/mediapipe/wasm`.
- O protótipo acompanha somente a parte superior do corpo. As mãos são representadas pelos pulsos; rastreamento de dedos fica para uma próxima etapa.
- O Face Landmarker e Pose Landmarker são executados separadamente nesta primeira versão para manter o código simples e fácil de evoluir.
