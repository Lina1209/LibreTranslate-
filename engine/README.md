# LibreTranslate engine

This folder contains the standalone LibreTranslate + Argos Translate engine.

## Initial language set

The first configuration requests these languages:

- English (en), Russian (ru)
- Spanish (es), French (fr), German (de), Portuguese (pt)
- Chinese (zh), Turkish (tr), Arabic (ar), Hindi (hi)
- Ukrainian (uk), Kyrgyz (ky)

The `/languages` endpoint is the source of truth for the translation directions actually installed. Argos may use an intermediate language when a direct pair is not installed.

Kazakh (`kk`) is not included because no compatible model was confirmed in the standard Argos catalog during preparation. Kyrgyz (`ky`) is a separate language, not a substitute for Kazakh.

## Runtime

The container starts the official `libretranslate/libretranslate` image on port `10000`, enables model updates at startup, disables the built-in web UI, and exposes the JSON API. Initial request limits are 30 requests per minute per client, batches of up to 8 texts, and 5,000 characters per request.

## Render

The existing Render service is configured to use:

- Repository: `Lina1209/LibreTranslate-`
- Branch: `main`
- Docker context: `engine`
- Dockerfile: `engine/Dockerfile`
- Region: Frankfurt
- Plan: Free

The first boot downloads language models and may take several minutes. A free instance has limited RAM and ephemeral storage. The 12-language configuration may exceed its resource limits; if startup fails or models are downloaded again after a restart, move to a paid instance with enough memory and a persistent disk before expanding further.
