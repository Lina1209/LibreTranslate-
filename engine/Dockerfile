FROM libretranslate/libretranslate:latest

# Render exposes the public HTTP service on port 10000.
EXPOSE 10000

# The official LibreTranslate image provides the libretranslate entrypoint.
# The standard Argos model index currently provides English <-> Russian,
# but not Kazakh (kk).
CMD ["--host", "0.0.0.0", "--port", "10000", "--load-only", "en,ru", "--threads", "2", "--req-limit", "30", "--batch-limit", "8", "--char-limit", "5000", "--disable-web-ui"]
