# Baixador de Música

Web app local para buscar e baixar músicas e vídeos do YouTube em MP3 ou MP4.

Funciona inteiramente no seu computador — sem servidores externos, sem conta, sem assinatura.

## Funcionalidades

- Busca no YouTube por nome da música ou artista
- Download individual em MP3 (192 kbps) ou MP4
- Download em massa via lista de músicas (uma por linha)
- Player de áudio integrado para MP3
- Player de vídeo integrado para MP4
- Gerenciamento de arquivos baixados (reproduzir, baixar, excluir)
- Acompanhamento de fila de downloads em tempo real

## Requisitos

- [Node.js](https://nodejs.org/) 18 ou superior
- [yt-dlp](https://github.com/yt-dlp/yt-dlp/releases/latest) — `yt-dlp.exe`
- [FFmpeg](https://ffmpeg.org/download.html) — `ffmpeg.exe`

## Instalação

### 1. Clone o repositório

```sh
git clone https://github.com/mayconcoutinhodev/baixando-musica-spotfy.git
cd baixando-musica-spotfy
```

### 2. Instale as dependências Node

```sh
npm install
```

### 3. Adicione os binários

Crie a pasta `ffmpeg/bin/` e coloque os seguintes executáveis dentro dela:

```text
ffmpeg/bin/
├── ffmpeg.exe    ← https://ffmpeg.org/download.html
└── yt-dlp.exe   ← https://github.com/yt-dlp/yt-dlp/releases/latest
```

### 4. Inicie o servidor

```sh
npm start
```

Abra no navegador o endereço exibido no terminal (ex: `http://127.0.0.1:52341`).

> O servidor escuta apenas em `127.0.0.1` — não é acessível pela rede local.

## Download em massa

Crie um arquivo `lista.txt` na raiz do projeto com uma música por linha:

```text
Bohemian Rhapsody
Stairway to Heaven
Hotel California
```

Na aba **Lista em Massa**, clique em **Carregar lista salva** para importar o arquivo e baixar tudo de uma vez.

## Estrutura do projeto

```text
├── server.js          # Servidor Fastify + API REST
├── public/
│   └── index.html     # Interface web (HTML/CSS/JS puro)
├── downloads/         # Arquivos baixados (criado automaticamente)
└── ffmpeg/bin/        # yt-dlp.exe + ffmpeg.exe (não incluídos no repo)
```

## Tecnologias

- [Fastify](https://fastify.dev/) — servidor HTTP
- [youtubei.js](https://github.com/LuanRT/YouTube.js) — busca no YouTube
- [yt-dlp](https://github.com/yt-dlp/yt-dlp) — download de vídeos
- [FFmpeg](https://ffmpeg.org/) — conversão de áudio

## Licença

MIT
