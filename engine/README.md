# LibreTranslate engine

This folder contains the standalone LibreTranslate + Argos Translate engine.

## Render service

The existing Render web service is configured to build with:

- Repository: `Lina1209/LibreTranslate-`
- Branch: `main`
- Runtime: Docker
- Docker context: `engine`
- Dockerfile: `engine/Dockerfile`
- Public port: `10000`

The service URL is `https://libretranslate-engine-lina.onrender.com`.

The first start downloads language models. The initial language set is English,
Russian, Spanish, French, German, Portuguese, Chinese, Turkish, Arabic, Hindi,
Ukrainian and Kyrgyz. The `/languages` endpoint is the source of truth for the
actual installed directions.

Kazakh (`kk`) is intentionally not listed: it is not present in the standard
Argos model catalog at the time this configuration was prepared. Kyrgyz (`ky`)
is a separate language, not a substitute for Kazakh.

## Important hosting note

The Render service currently uses the Free plan. Model downloads and memory
usage may exceed its limits, and its filesystem is not persistent across
restarts. If model installation fails or models are downloaded again after a
restart, move the service to a paid instance with a persistent disk before
increasing the language set further.
