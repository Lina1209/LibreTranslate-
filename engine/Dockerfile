FROM libretranslate/libretranslate:latest

# Render exposes the public HTTP service on port 10000.
EXPOSE 10000

# Practical multilingual set for the initial deployment. The API returns the
# exact language directions available from the installed Argos model packages.
CMD ["--host", "0.0.0.0", "--port", "10000", "--update-models", "--load-only", "en,ru,es,fr,de,pt,zh,tr,ar,hi,uk,ky", "--threads", "2", "--req-limit", "30", "--batch-limit", "8", "--char-limit", "5000", "--disable-web-ui"]
