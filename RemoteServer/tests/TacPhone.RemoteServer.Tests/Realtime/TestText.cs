using System.Text;

namespace TacPhone.RemoteServer.Tests.Realtime;

/// <summary>UTF-8 helper shared by the frame parser tests.</summary>
internal static class TestText
{
    public static byte[] Utf8(string json) => Encoding.UTF8.GetBytes(json);
}
