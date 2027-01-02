import React from "react";

// A missing offline chunk should never take the balance screen down with it.
export default class PanelBoundary extends React.Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="sync-notice failed" role="alert">
        <span>{this.props.label} belum tersedia. Periksa koneksi, lalu muat ulang.</span>
        {this.props.onClose && <button type="button" onClick={this.props.onClose}>Tutup</button>}
      </div>
    );
  }
}
