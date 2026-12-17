// Android app only: a WebView cannot download blob files or open the share sheet, so PDFs
// go to the native app (window.EllipseApp) instead. A normal browser stops at the first line.
(function connectAndroidApp() {
    if (!window.EllipseApp) return;

    function readBase64(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result.split(',')[1]);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
        });
    }

    function isFileDownload(link) {
        return link.hasAttribute('download') && /^(blob|data):/i.test(link.href);
    }

    async function saveInApp(link) {
        const filename = link.download || 'document.pdf';
        try {
            const response = await fetch(link.href);
            window.EllipseApp.savePdf(await readBase64(await response.blob()), filename);
        } catch (error) {
            alert('Could not save the PDF. Please try again.');
        }
    }

    // jsPDF's save() dispatches a click on a link that is never added to the page, so a
    // listener on document would not see it.
    const linkProto = HTMLAnchorElement.prototype;
    const nativeDispatchEvent = linkProto.dispatchEvent;
    const nativeClick = linkProto.click;

    linkProto.dispatchEvent = function (event) {
        if (event && event.type === 'click' && isFileDownload(this)) {
            saveInApp(this);
            return true;
        }
        return nativeDispatchEvent.apply(this, arguments);
    };

    linkProto.click = function () {
        if (isFileDownload(this)) {
            saveInApp(this);
            return;
        }
        nativeClick.apply(this, arguments);
    };

    navigator.canShare = (data) => Boolean(data && data.files && data.files.length);

    navigator.share = async (data) => {
        if (!navigator.canShare(data)) throw new TypeError('Only files can be shared from the app.');
        const file = data.files[0];
        window.EllipseApp.sharePdf(await readBase64(file), file.name, data.text || '');
    };
})();
