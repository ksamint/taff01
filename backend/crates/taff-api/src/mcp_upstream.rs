use std::time::Duration;

use axum::{
    body::Body,
    extract::{Request, State},
    http::{HeaderMap, HeaderName, StatusCode, Uri, header, uri::Authority},
    response::{IntoResponse, Response},
};
use hyper_util::{
    client::legacy::{Client, connect::HttpConnector},
    rt::TokioExecutor,
};

use crate::AppState;

#[derive(Clone)]
pub(crate) struct McpUpstream {
    authority: Authority,
    client: Client<HttpConnector, Body>,
}

impl McpUpstream {
    pub(crate) fn new(url: &str) -> anyhow::Result<Self> {
        let uri: Uri = url
            .parse()
            .map_err(|_| anyhow::anyhow!("invalid MCP_UPSTREAM_URL"))?;
        let authority = uri
            .authority()
            .filter(|authority| !authority.as_str().contains('@'))
            .cloned()
            .ok_or_else(|| anyhow::anyhow!("MCP_UPSTREAM_URL requires an authority"))?;
        anyhow::ensure!(
            uri.scheme_str() == Some("http") && uri.path() == "/" && uri.query().is_none(),
            "MCP_UPSTREAM_URL requires an internal HTTP origin"
        );
        let mut connector = HttpConnector::new();
        connector.set_connect_timeout(Some(Duration::from_secs(3)));
        let client = Client::builder(TokioExecutor::new()).build(connector);
        Ok(Self { authority, client })
    }

    pub(crate) async fn send(&self, mut request: Request) -> Response {
        let Some(path) = request.uri().path_and_query() else {
            return StatusCode::BAD_REQUEST.into_response();
        };
        let Ok(uri) = Uri::builder()
            .scheme("http")
            .authority(self.authority.clone())
            .path_and_query(path.clone())
            .build()
        else {
            return StatusCode::BAD_REQUEST.into_response();
        };
        *request.uri_mut() = uri;
        remove_hop_headers(request.headers_mut());
        match self.client.request(request).await {
            Ok(response) => {
                let (mut parts, body) = response.into_parts();
                remove_hop_headers(&mut parts.headers);
                Response::from_parts(parts, Body::new(body))
            }
            Err(_) => StatusCode::BAD_GATEWAY.into_response(),
        }
    }
}

fn remove_hop_headers(headers: &mut HeaderMap) {
    let named: Vec<_> = headers
        .get_all(header::CONNECTION)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .filter_map(|name| HeaderName::from_bytes(name.trim().as_bytes()).ok())
        .collect();
    // Each hop sets its own framing and drops fields nominated by Connection.
    for name in named {
        headers.remove(name);
    }
    for name in [
        "connection",
        "keep-alive",
        "proxy-authenticate",
        "proxy-authorization",
        "proxy-connection",
        "te",
        "trailer",
        "transfer-encoding",
        "upgrade",
    ] {
        headers.remove(name);
    }
}

pub(crate) async fn forward(State(state): State<AppState>, request: Request) -> Response {
    match (&state.mcp_upstream, &state.mcp_reads) {
        (Some(upstream), Some(settings)) => {
            crate::mcp_read_tools::dispatch(&state, settings, upstream, request).await
        }
        (Some(upstream), None) => upstream.send(request).await,
        (None, _) => StatusCode::BAD_GATEWAY.into_response(),
    }
}
