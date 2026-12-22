package com.nalammesh.app;

import android.content.Context;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Printing from the app (lib/native/print.ts). Android's WebView ignores
 * window.print(), so a page that prints — the patient wristband — hands its
 * printable HTML here instead: it is laid out in a WebView of its own, with
 * JavaScript, file access and network loads off, and passed to the system print
 * dialog, which also offers "Save as PDF".
 */
@CapacitorPlugin(name = "NalamPrint")
public class PrintPlugin extends Plugin {

    /** Held until the print framework is done with it; a collected WebView ends the job. */
    private WebView printing;

    @PluginMethod
    public void printHtml(PluginCall call) {
        String html = call.getString("html");
        String jobName = call.getString("jobName", "NalamMesh");
        if (html == null || html.isEmpty()) {
            call.reject("Nothing to print");
            return;
        }

        getActivity().runOnUiThread(() -> {
            WebView view = new WebView(getActivity());
            WebSettings settings = view.getSettings();
            settings.setJavaScriptEnabled(false);
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);
            settings.setBlockNetworkLoads(true);
            view.setWebViewClient(new WebViewClient() {
                private boolean started = false;

                @Override
                public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                    return true; // a printout follows no links
                }

                @Override
                public void onPageFinished(WebView v, String url) {
                    if (started) return;
                    started = true;
                    PrintManager printManager = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                    if (printManager == null) {
                        release(v);
                        call.reject("Printing is not available on this device");
                        return;
                    }
                    printManager.print(jobName, new Releasing(v.createPrintDocumentAdapter(jobName), v), new PrintAttributes.Builder().build());
                    call.resolve();
                }
            });
            printing = view;
            view.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
        });
    }

    private void release(WebView view) {
        if (printing == view) printing = null;
        view.destroy();
    }

    /** The WebView's own adapter, which lets the WebView go once the job is spooled or cancelled. */
    private final class Releasing extends PrintDocumentAdapter {
        private final PrintDocumentAdapter inner;
        private final WebView view;

        Releasing(PrintDocumentAdapter inner, WebView view) {
            this.inner = inner;
            this.view = view;
        }

        @Override
        public void onStart() {
            inner.onStart();
        }

        @Override
        public void onLayout(PrintAttributes oldAttributes, PrintAttributes newAttributes, CancellationSignal cancellationSignal, LayoutResultCallback callback, Bundle extras) {
            inner.onLayout(oldAttributes, newAttributes, cancellationSignal, callback, extras);
        }

        @Override
        public void onWrite(PageRange[] pages, ParcelFileDescriptor destination, CancellationSignal cancellationSignal, WriteResultCallback callback) {
            inner.onWrite(pages, destination, cancellationSignal, callback);
        }

        @Override
        public void onFinish() {
            inner.onFinish();
            getActivity().runOnUiThread(() -> release(view));
        }
    }
}
