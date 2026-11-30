FROM clamav/clamav:stable@sha256:bda39705e291105049c3936e2803ac90b955172af8030f94f05dce1252df6c6d
USER root
RUN apk add --no-cache su-exec nodejs qpdf poppler-utils font-dejavu fontconfig tesseract-ocr tesseract-ocr-data-spa tesseract-ocr-data-eng
WORKDIR /app
COPY analyze.mjs server.mjs start.sh /app/
RUN chmod 755 /app/start.sh
# Startup fixes ownership of a newly mounted signatures disk, then drops privileges.
ENV PORT=4319 GATEWAY_BIND_ADDRESS=0.0.0.0 XDG_CACHE_HOME=/tmp/font-cache HOME=/tmp
EXPOSE 4319
# The base image probes clamd, but this service runs clamscan on demand.
HEALTHCHECK --interval=30s --timeout=10s --start-period=120s --retries=3 CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || '4319') + '/readyz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
ENTRYPOINT ["/app/start.sh"]
