package docs

import (
	"embed"
)

// FS contains the embedded Swagger UI HTML, OpenAPI JSON and YAML specifications.
//
//go:embed index.html swagger.json swagger.yaml
var FS embed.FS

// SwaggerJSON contains raw OpenAPI 3.0 specification in JSON format.
//
//go:embed swagger.json
var SwaggerJSON []byte

// SwaggerYAML contains raw OpenAPI 3.0 specification in YAML format.
//
//go:embed swagger.yaml
var SwaggerYAML []byte

