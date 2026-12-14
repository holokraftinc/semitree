<?php
/**
 * Semitree CMS — security hardening.
 *
 * The public REST API stays enabled (headless needs it) but only serves public,
 * published content by default. This file removes needless attack surface. It
 * does NOT disable the REST API and does NOT touch application passwords used
 * for authenticated writes.
 */

if ( ! defined( 'ABSPATH' ) ) { exit; }

// Disable XML-RPC (already blocked at the GoDaddy edge; belt and braces).
add_filter( 'xmlrpc_enabled', '__return_false' );
add_filter( 'xmlrpc_methods', '__return_empty_array' );

// Remove the WordPress version generator meta/headers.
remove_action( 'wp_head', 'wp_generator' );
add_filter( 'the_generator', '__return_empty_string' );

// Block ?author=N enumeration on the front end (headless has no author archives).
add_action( 'template_redirect', 'semitree_block_author_enum' );
function semitree_block_author_enum() {
	if ( ! is_admin() && isset( $_GET['author'] ) && ! is_user_logged_in() ) {
		wp_safe_redirect( home_url( '/' ), 301 );
		exit;
	}
}

/**
 * Defence in depth: on the REST users endpoint, unauthenticated requests only
 * ever receive public, safe fields. WordPress already withholds email/roles and
 * lists only authors of published posts; we additionally strip anything that is
 * not needed publicly.
 */
add_filter( 'rest_prepare_user', 'semitree_filter_user_response', 10, 3 );
function semitree_filter_user_response( $response, $user, $request ) {
	if ( is_user_logged_in() ) {
		return $response; // authenticated/admin contexts keep full data
	}
	$data = $response->get_data();
	foreach ( array( 'email', 'roles', 'capabilities', 'extra_capabilities', 'registered_date', 'username', 'first_name', 'last_name', 'nickname' ) as $sensitive ) {
		unset( $data[ $sensitive ] );
	}
	$response->set_data( $data );
	return $response;
}

// Never expose the private subscriber store, drafts, or private content publicly.
// (Handled by post type registration: st_subscriber is show_in_rest=false and
// WordPress only returns 'publish' status to unauthenticated REST requests.)

/**
 * CORS: allow ONLY the Semitree public origin(s) to read the REST API, instead
 * of WordPress's default permissive echo. Origins derive from the public base
 * (Settings), plus the www variant, and are filterable.
 */
function semitree_allowed_origins() {
	$base = semitree_public_base();
	$origins = array( untrailingslashit( $base ) );
	$host = wp_parse_url( $base, PHP_URL_HOST );
	if ( $host && strpos( $host, 'www.' ) !== 0 ) {
		$origins[] = preg_replace( '#^(https?://)#', '$1www.', untrailingslashit( $base ) );
	}
	return apply_filters( 'semitree_allowed_origins', array_values( array_unique( $origins ) ) );
}

add_action( 'rest_api_init', 'semitree_restrict_cors', 15 );
function semitree_restrict_cors() {
	remove_filter( 'rest_pre_serve_request', 'rest_send_cors_headers' );
	add_filter( 'rest_pre_serve_request', 'semitree_send_cors_headers', 10, 1 );
}

function semitree_send_cors_headers( $value ) {
	$origin = get_http_origin();
	if ( $origin && in_array( untrailingslashit( $origin ), semitree_allowed_origins(), true ) ) {
		header( 'Access-Control-Allow-Origin: ' . esc_url_raw( $origin ) );
		header( 'Access-Control-Allow-Methods: GET, POST, OPTIONS' );
		header( 'Access-Control-Allow-Headers: Content-Type' );
		header( 'Access-Control-Max-Age: 600' );
		header( 'Vary: Origin' );
	}
	return $value;
}

/**
 * Security review 2026-12-14: response headers on the CMS. cms.semitree.in is a separate host from the static
 * site, so it can (and should) send real headers. Only the safe, non-breaking ones are set here; HSTS belongs on
 * the hosting panel or CDN once HTTPS is confirmed everywhere (docs/SECURITY_REPORT.md, manual steps).
 */
add_action( 'send_headers', 'semitree_security_headers' );
add_filter( 'rest_post_dispatch', 'semitree_rest_security_headers', 10, 1 );
function semitree_security_headers() {
	if ( headers_sent() ) { return; }
	header( 'X-Content-Type-Options: nosniff' );
	header( 'Referrer-Policy: strict-origin-when-cross-origin' );
	header( 'Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()' );
	// The admin and front end are never meant to be framed by another site.
	header( 'X-Frame-Options: SAMEORIGIN' );
}
function semitree_rest_security_headers( $response ) {
	if ( $response instanceof WP_REST_Response ) {
		$response->header( 'X-Content-Type-Options', 'nosniff' );
		$response->header( 'Referrer-Policy', 'strict-origin-when-cross-origin' );
	}
	return $response;
}

/**
 * Security review 2026-12-14: hide the user list from visitors entirely. The headless site never reads
 * /wp/v2/users (author details come from the post's own fields), and the list helps password-guessing bots.
 * Logged-in editors keep it.
 */
add_filter( 'rest_endpoints', 'semitree_hide_user_endpoints' );
function semitree_hide_user_endpoints( $endpoints ) {
	if ( is_user_logged_in() ) { return $endpoints; }
	foreach ( array( '/wp/v2/users', '/wp/v2/users/(?P<id>[\\d]+)' ) as $route ) {
		if ( isset( $endpoints[ $route ] ) ) { unset( $endpoints[ $route ] ); }
	}
	return $endpoints;
}
