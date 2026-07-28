package irc

import (
	"bufio"
	"net"
	"strings"
	"testing"
)

func TestParsePrivmsg(t *testing.T) {
	sender, target, content, ok := parsePrivmsg(":alice!u@host PRIVMSG #room :hello world")
	if !ok || sender != "alice" || target != "#room" || content != "hello world" {
		t.Fatalf("unexpected parse: %q %q %q %v", sender, target, content, ok)
	}
}
func TestSanitize(t *testing.T) {
	if got := sanitize("hello\r\nOPER root"); got != "hello  OPER root" {
		t.Fatalf("sanitize = %q", got)
	}
}

func TestUserNickIsStableAndOrganizationScoped(t *testing.T) {
	first := UserNick(1, 42)
	if first != UserNick(1, 42) {
		t.Fatal("user nick is not stable")
	}
	if first == UserNick(2, 42) {
		t.Fatal("user nick is not organization scoped")
	}
	if len(first) > 30 {
		t.Fatalf("user nick is too long: %q", first)
	}
}

func TestRegisterWaitsForWelcomeAndAnswersPing(t *testing.T) {
	server, connection := net.Pipe()
	defer server.Close()
	defer connection.Close()

	serverErr := make(chan error, 1)
	go func() {
		reader := bufio.NewReader(server)
		for _, expected := range []string{"NICK tacla_test", "USER tacla_test 0 * :Tacla organization bridge"} {
			line, err := reader.ReadString('\n')
			if err != nil {
				serverErr <- err
				return
			}
			if strings.TrimSpace(line) != expected {
				serverErr <- &unexpectedLine{got: strings.TrimSpace(line), want: expected}
				return
			}
		}
		if _, err := server.Write([]byte("PING :registration-token\r\n")); err != nil {
			serverErr <- err
			return
		}
		pong, err := reader.ReadString('\n')
		if err != nil {
			serverErr <- err
			return
		}
		if strings.TrimSpace(pong) != "PONG :registration-token" {
			serverErr <- &unexpectedLine{got: strings.TrimSpace(pong), want: "PONG :registration-token"}
			return
		}
		_, err = server.Write([]byte(":irc.example 001 tacla_test :Welcome\r\n"))
		serverErr <- err
	}()

	c := &client{conn: connection, joined: make(map[string]channelInfo)}
	if err := register(c, "tacla_test", ""); err != nil {
		t.Fatal(err)
	}
	if err := <-serverErr; err != nil {
		t.Fatal(err)
	}
}

type unexpectedLine struct{ got, want string }

func (e *unexpectedLine) Error() string { return "line = " + e.got + ", want " + e.want }
